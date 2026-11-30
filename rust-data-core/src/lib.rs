use std::collections::{HashMap, VecDeque};
use std::borrow::Cow;
use std::ffi::c_void;
use std::sync::{Mutex, MutexGuard, OnceLock};
use serde_json::value::RawValue;

pub const MAX_CACHE_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_ENTRY_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_TRANSFER_BYTES: usize = 1024 * 1024;
pub const MAX_BATCH_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 256;
const DEFAULT_CACHE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone)]
struct Entry {
    revision: String,
    bytes: Vec<u8>,
    generation: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CacheStats {
    pub budget_bytes: usize,
    pub used_bytes: usize,
    pub entries: usize,
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
    pub rejected_oversize: u64,
}

/// A volatile, byte-bounded FIFO cache for serialized detail records. Durable data
/// remains in IndexedDB; this cache is disposable and can always be rebuilt.
pub struct DetailCache {
    rows: HashMap<String, Entry>,
    order: VecDeque<(String, u64)>,
    stats: CacheStats,
    sequence: u64,
}

#[derive(serde::Deserialize)]
struct DetailBatchPutRow<'a> {
    #[serde(borrow)] key: Option<Cow<'a, str>>,
    #[serde(borrow)] revision: Option<Cow<'a, str>>,
    #[serde(borrow)] details: Option<&'a RawValue>,
}

#[derive(serde::Deserialize)]
struct DetailBatchLookupRow<'a> {
    #[serde(borrow)] key: Option<Cow<'a, str>>,
    #[serde(borrow)] revision: Option<Cow<'a, str>>,
}

#[derive(serde::Deserialize)]
struct DetailBatchPutTuple<'a>(
    #[serde(borrow)] Option<Cow<'a, str>>,
    #[serde(borrow)] Option<Cow<'a, str>>,
    #[serde(borrow)] Option<&'a RawValue>,
);

#[derive(serde::Deserialize)]
struct DetailBatchLookupTuple<'a>(
    #[serde(borrow)] Option<Cow<'a, str>>,
    #[serde(borrow)] Option<Cow<'a, str>>,
);

/// Compact direct-WebView wire format: [[key, revision, details], ...].
/// The details field remains RawValue so Rust does not build a JSON tree.
fn put_detail_batch_compact(rows_json: &str, core: &mut DetailCache) -> Option<String> {
    if rows_json.len() > MAX_BATCH_BYTES { return None; }
    let rows: Vec<Option<DetailBatchPutTuple<'_>>> = serde_json::from_str(rows_json).ok()?;
    let results = rows.into_iter().map(|row| {
        let Some(DetailBatchPutTuple(Some(key), Some(revision), Some(details))) = row else { return false; };
        let value = details.get().as_bytes();
        value.first() == Some(&b'{') && value.len() <= MAX_ENTRY_BYTES && core.put(key.into_owned(), revision.into_owned(), value.to_vec())
    }).collect::<Vec<_>>();
    serde_json::to_string(&results).ok()
}

fn get_detail_batch_compact(rows_json: &str, core: &mut DetailCache) -> Option<String> {
    if rows_json.len() > MAX_BATCH_BYTES { return None; }
    let rows: Vec<Option<DetailBatchLookupTuple<'_>>> = serde_json::from_str(rows_json).ok()?;
    let mut capacity = 2usize.saturating_add(rows.len().saturating_sub(1));
    for row in &rows {
        let Some(DetailBatchLookupTuple(Some(key), Some(revision))) = row.as_ref() else { continue; };
        if let Some(entry) = core.rows.get(key.as_ref()).filter(|entry| entry.revision == revision.as_ref()) {
            capacity = capacity.saturating_add(entry.bytes.len());
        } else { capacity = capacity.saturating_add(4); }
    }
    let mut encoded = String::with_capacity(capacity.min(MAX_BATCH_BYTES));
    encoded.push('[');
    for (index, row) in rows.into_iter().enumerate() {
        if index > 0 { encoded.push(','); }
        let Some(DetailBatchLookupTuple(Some(key), Some(revision))) = row else { encoded.push_str("null"); continue; };
        if let Some(value) = core.get_ref(key.as_ref(), revision.as_ref()).and_then(|bytes| std::str::from_utf8(bytes).ok()) {
            encoded.push_str(value);
        } else { encoded.push_str("null"); }
    }
    encoded.push(']');
    Some(encoded)
}

fn put_detail_batch(rows_json: &str, core: &mut DetailCache) -> Option<String> {
    if rows_json.len() > MAX_BATCH_BYTES { return None; }
    let rows: Vec<Option<DetailBatchPutRow<'_>>> = serde_json::from_str(rows_json).ok()?;
    let results = rows.into_iter().map(|row| {
        let Some(row) = row else { return false; };
        let (Some(key), Some(revision), Some(details)) = (row.key, row.revision, row.details) else { return false; };
        let value = details.get().as_bytes();
        if value.first() != Some(&b'{') || value.len() > MAX_ENTRY_BYTES { return false; }
        core.put(key.into_owned(), revision.into_owned(), value.to_vec())
    }).collect::<Vec<_>>();
    serde_json::to_string(&results).ok()
}

fn get_detail_batch(rows_json: &str, core: &mut DetailCache) -> Option<String> {
    if rows_json.len() > MAX_BATCH_BYTES { return None; }
    // Deserialize only borrowed keys/revisions. serde_json skips unknown fields
    // such as detail payloads without materializing their JSON trees.
    let rows: Vec<Option<DetailBatchLookupRow<'_>>> = serde_json::from_str(rows_json).ok()?;
    // The response is usually much larger than the lookup request because it
    // contains full detail JSON. Estimate its exact encoded size up front so
    // large batches do not repeatedly grow and copy the output String.
    let mut encoded_capacity = 2usize;
    for (index, row) in rows.iter().enumerate() {
        if index > 0 { encoded_capacity = encoded_capacity.saturating_add(1); }
        let Some(row) = row.as_ref() else { continue; };
        let (Some(key), Some(revision)) = (row.key.as_ref(), row.revision.as_ref()) else { continue; };
        let Some(entry) = core.rows.get(key.as_ref()).filter(|entry| entry.revision == revision.as_ref()) else { continue; };
        let key_json_len = serde_json::to_string(key.as_ref()).ok()?.len();
        encoded_capacity = encoded_capacity
            .saturating_add(7) // {"key":
            .saturating_add(key_json_len)
            .saturating_add(11) // ,"details":
            .saturating_add(entry.bytes.len())
            .saturating_add(1); // }
    }
    let mut encoded = String::with_capacity(encoded_capacity.min(MAX_BATCH_BYTES));
    encoded.push('[');
    for (index, row) in rows.into_iter().enumerate() {
        if index > 0 { encoded.push(','); }
        let Some(row) = row else { encoded.push_str("null"); continue; };
        let (Some(key), Some(revision)) = (row.key, row.revision) else { encoded.push_str("null"); continue; };
        if let Some(value) = core.get_ref(key.as_ref(), revision.as_ref()).and_then(|bytes| std::str::from_utf8(bytes).ok()) {
            encoded.push_str("{\"key\":");
            encoded.push_str(&serde_json::to_string(key.as_ref()).ok()?);
            encoded.push_str(",\"details\":");
            encoded.push_str(value);
            encoded.push('}');
        } else { encoded.push_str("null"); }
    }
    encoded.push(']');
    Some(encoded)
}

impl DetailCache {
    pub fn new(budget_bytes: usize) -> Self {
        Self {
            rows: HashMap::new(),
            order: VecDeque::new(),
            stats: CacheStats { budget_bytes: budget_bytes.min(MAX_CACHE_BYTES), ..CacheStats::default() },
            sequence: 0,
        }
    }

    pub fn put(&mut self, key: String, revision: String, bytes: Vec<u8>) -> bool {
        if key.is_empty() || key.len() > 512 || revision.is_empty() || revision.len() > 256 || bytes.is_empty() {
            return false;
        }
        if bytes.len() > MAX_ENTRY_BYTES || bytes.len() > self.stats.budget_bytes || self.stats.budget_bytes == 0 {
            self.stats.rejected_oversize = self.stats.rejected_oversize.saturating_add(1);
            return false;
        }
        if let Some(old) = self.rows.remove(&key) {
            self.stats.used_bytes = self.stats.used_bytes.saturating_sub(old.bytes.len());
        }
        while self.stats.used_bytes.saturating_add(bytes.len()) > self.stats.budget_bytes || self.rows.len() >= MAX_ENTRIES {
            if !self.evict_oldest() { break; }
        }
        self.sequence = self.sequence.wrapping_add(1);
        self.stats.used_bytes += bytes.len();
        self.rows.insert(key.clone(), Entry { revision, bytes, generation: self.sequence });
        self.order.push_back((key, self.sequence));
        self.compact_order_if_needed();
        true
    }

    pub fn get(&mut self, key: &str, revision: &str) -> Option<Vec<u8>> {
        let Some(entry) = self.rows.get(key) else {
            self.stats.misses = self.stats.misses.saturating_add(1);
            return None;
        };
        if entry.revision != revision {
            self.stats.misses = self.stats.misses.saturating_add(1);
            return None;
        }
        let bytes = entry.bytes.clone();
        self.stats.hits = self.stats.hits.saturating_add(1);
        Some(bytes)
    }

    pub fn get_ref(&mut self, key: &str, revision: &str) -> Option<&[u8]> {
        let hit = self.rows.get(key).is_some_and(|entry| entry.revision == revision);
        if hit { self.stats.hits = self.stats.hits.saturating_add(1); }
        else { self.stats.misses = self.stats.misses.saturating_add(1); }
        if hit { self.rows.get(key).map(|entry| entry.bytes.as_slice()) } else { None }
    }

    pub fn matching_entry_len(&self, key: &str, revision: &str) -> usize {
        self.rows.get(key).filter(|entry| entry.revision == revision).map_or(0, |entry| entry.bytes.len())
    }

    pub fn get_ref_bounded(&mut self, key: &str, revision: &str, max_bytes: usize) -> Result<Option<&[u8]>, ()> {
        if self.matching_entry_len(key, revision) > max_bytes { return Err(()); }
        Ok(self.get_ref(key, revision))
    }

    pub fn remove(&mut self, key: &str) -> bool {
        if let Some(entry) = self.rows.remove(key) {
            self.stats.used_bytes = self.stats.used_bytes.saturating_sub(entry.bytes.len());
            self.compact_order();
            true
        } else { false }
    }

    pub fn set_budget(&mut self, budget_bytes: usize) -> usize {
        self.stats.budget_bytes = budget_bytes.min(MAX_CACHE_BYTES);
        while self.stats.used_bytes > self.stats.budget_bytes || self.rows.len() > MAX_ENTRIES {
            if !self.evict_oldest() { break; }
        }
        self.compact_order_if_needed();
        self.release_storage();
        self.stats.budget_bytes
    }

    pub fn clear(&mut self) {
        self.rows.clear();
        self.order.clear();
        self.stats.used_bytes = 0;
        self.release_storage();
    }

    pub fn stats(&self) -> CacheStats {
        CacheStats { entries: self.rows.len(), ..self.stats }
    }

    fn evict_oldest(&mut self) -> bool {
        while let Some((key, generation)) = self.order.pop_front() {
            if self.rows.get(&key).is_some_and(|entry| entry.generation == generation) {
                if let Some(entry) = self.rows.remove(&key) {
                    self.stats.used_bytes = self.stats.used_bytes.saturating_sub(entry.bytes.len());
                    self.stats.evictions = self.stats.evictions.saturating_add(1);
                    return true;
                }
            }
        }
        false
    }

    fn compact_order_if_needed(&mut self) {
        if self.order.len() > self.rows.len().saturating_mul(4).max(1024) { self.compact_order(); }
    }

    fn compact_order(&mut self) {
        self.order = self.rows.iter().map(|(key, entry)| (key.clone(), entry.generation)).collect();
        self.order.make_contiguous().sort_by_key(|(_, generation)| *generation);
    }

    fn release_storage(&mut self) {
        self.rows.shrink_to_fit();
        self.order.shrink_to_fit();
    }
}

static DETAIL_CACHE: OnceLock<Mutex<DetailCache>> = OnceLock::new();
fn cache() -> MutexGuard<'static, DetailCache> {
    DETAIL_CACHE.get_or_init(|| Mutex::new(DetailCache::new(DEFAULT_CACHE_BYTES)))
        .lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// JNI is intentionally dependency-free so the exact same core can be tested
// offline and shipped in both Android apps without a second runtime.
type JniEnv = *mut c_void;
type JObject = *mut c_void;
type JString = *mut c_void;
type JByteArray = *mut c_void;
type JChar = u16;

unsafe fn jni_fn<T: Copy>(env: JniEnv, index: usize) -> T {
    let functions = unsafe { *(env as *mut *const *const c_void) };
    unsafe { std::mem::transmute_copy(&*functions.add(index)) }
}

unsafe fn read_java_string(env: JniEnv, value: JString) -> Option<String> {
    if value.is_null() { return None; }
    let length: unsafe extern "system" fn(JniEnv, JString) -> i32 = unsafe { jni_fn(env, 164) };
    let chars: unsafe extern "system" fn(JniEnv, JString, *mut u8) -> *const JChar = unsafe { jni_fn(env, 165) };
    let release: unsafe extern "system" fn(JniEnv, JString, *const JChar) = unsafe { jni_fn(env, 166) };
    let count = unsafe { length(env, value) };
    if count < 0 || count as usize > MAX_ENTRY_BYTES { return None; }
    let ptr = unsafe { chars(env, value, std::ptr::null_mut()) };
    if ptr.is_null() { return None; }
    let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
    let result = String::from_utf16(slice).ok();
    unsafe { release(env, value, ptr); }
    result
}

unsafe fn new_java_string(env: JniEnv, value: &str) -> JString {
    let utf16: Vec<u16> = value.encode_utf16().collect();
    let create: unsafe extern "system" fn(JniEnv, *const JChar, i32) -> JString = unsafe { jni_fn(env, 163) };
    unsafe { create(env, utf16.as_ptr(), utf16.len().min(i32::MAX as usize) as i32) }
}

unsafe fn read_java_byte_array(env: JniEnv, value: JByteArray) -> Option<Vec<u8>> {
    if value.is_null() { return None; }
    let array_length_fn: unsafe extern "system" fn(JniEnv, JByteArray) -> i32 = unsafe { jni_fn(env, 171) };
    let read: unsafe extern "system" fn(JniEnv, JByteArray, i32, i32, *mut i8) = unsafe { jni_fn(env, 200) };
    let count = unsafe { array_length_fn(env, value) };
    if count < 0 || count as usize > MAX_BATCH_BYTES { return None; }
    let mut bytes = vec![0u8; count as usize];
    if count > 0 { unsafe { read(env, value, 0, count, bytes.as_mut_ptr().cast()); } }
    Some(bytes)
}

unsafe fn new_java_byte_array(env: JniEnv, bytes: &[u8]) -> JByteArray {
    if bytes.len() > i32::MAX as usize { return std::ptr::null_mut(); }
    let create: unsafe extern "system" fn(JniEnv, i32) -> JByteArray = unsafe { jni_fn(env, 176) };
    let write: unsafe extern "system" fn(JniEnv, JByteArray, i32, i32, *const i8) = unsafe { jni_fn(env, 208) };
    let array = unsafe { create(env, bytes.len() as i32) };
    if array.is_null() { return array; }
    if !bytes.is_empty() { unsafe { write(env, array, 0, bytes.len() as i32, bytes.as_ptr().cast()); } }
    array
}

fn encode_stats(stats: CacheStats) -> String {
    format!("{{\"budgetBytes\":{},\"usedBytes\":{},\"entries\":{},\"hits\":{},\"misses\":{},\"evictions\":{},\"rejectedOversize\":{}}}",
        stats.budget_bytes, stats.used_bytes, stats.entries, stats.hits, stats.misses, stats.evictions, stats.rejected_oversize)
}

/// Remove device-only artwork paths before a record crosses devices. The
/// selected SAF folder URI is device scoped, and blob URLs only live for the
/// current WebView session. Embedded transferImages data URLs are portable and
/// deliberately retained. This runs for both backup export and restore input.
pub fn sanitize_transfer_record(json: &str) -> Option<String> {
    if json.len() > MAX_TRANSFER_BYTES { return None; }
    let mut value: serde_json::Value = serde_json::from_str(json).ok()?;
    if !value.is_object() && !value.is_array() { return None; }
    fn clean(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Object(object) => {
                for key in ["localThumbnailData", "localPortraitData", "localLandscapeData", "localImageData", "localImageFiles", "thumbnailPath", "thumbnailMime", "localImageFingerprint"] {
                    object.remove(key);
                }
                for child in object.values_mut() { clean(child); }
            }
            serde_json::Value::Array(values) => values.iter_mut().for_each(clean),
            serde_json::Value::String(text) if text.get(..5).is_some_and(|prefix| prefix.eq_ignore_ascii_case("blob:")) => text.clear(),
            _ => {}
        }
    }
    clean(&mut value);
    serde_json::to_string(&value).ok()
}

/// Build the per-title "fill missing fields" patch used while restoring a
/// portable transfer. Pair matching remains app-specific; this pure data
/// decision runs in Rust for bounded batches before the app writes IndexedDB.
pub fn plan_transfer_patches(json: &str) -> Option<String> {
    if json.len() > MAX_TRANSFER_BYTES { return None; }
    let rows: serde_json::Value = serde_json::from_str(json).ok()?;
    let serde_json::Value::Array(rows) = rows else { return None; };
    fn empty(value: Option<&serde_json::Value>) -> bool {
        match value {
            None | Some(serde_json::Value::Null) => true,
            Some(serde_json::Value::String(text)) => text.is_empty(),
            Some(serde_json::Value::Number(number)) => number.as_f64() == Some(0.0),
            Some(serde_json::Value::Bool(value)) => !value,
            Some(serde_json::Value::Array(values)) => values.is_empty(),
            Some(serde_json::Value::Object(values)) => values.is_empty(),
        }
    }
    let mut patches = Vec::with_capacity(rows.len());
    for row in rows {
        let existing = row.get("existing").and_then(serde_json::Value::as_object);
        let incoming = row.get("incoming").and_then(serde_json::Value::as_object);
        let fields = row.get("fields").and_then(serde_json::Value::as_array);
        let (Some(existing), Some(incoming), Some(fields)) = (existing, incoming, fields) else { return None; };
        let mut patch = serde_json::Map::new();
        for field in fields.iter().filter_map(serde_json::Value::as_str) {
            let current = existing.get(field);
            let restored = incoming.get(field);
            if empty(current) && !empty(restored) {
                if let Some(value) = restored { patch.insert(field.to_owned(), value.clone()); }
            }
        }
        patches.push(if patch.is_empty() { serde_json::Value::Null } else { serde_json::Value::Object(patch) });
    }
    serde_json::to_string(&patches).ok()
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeSanitizeTransferRecord(env: JniEnv, _class: JObject, json: JString) -> JString {
    let Some(json) = (unsafe { read_java_string(env, json) }) else { return std::ptr::null_mut(); };
    let Some(cleaned) = sanitize_transfer_record(&json) else { return std::ptr::null_mut(); };
    unsafe { new_java_string(env, &cleaned) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativePlanTransferPatches(env: JniEnv, _class: JObject, json: JString) -> JString {
    let Some(json) = (unsafe { read_java_string(env, json) }) else { return std::ptr::null_mut(); };
    let Some(patches) = plan_transfer_patches(&json) else { return std::ptr::null_mut(); };
    unsafe { new_java_string(env, &patches) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeSetBudget(_env: JniEnv, _class: JObject, bytes: i64) -> i64 {
    cache().set_budget(bytes.max(0) as usize) as i64
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativePutDetail(env: JniEnv, _class: JObject, key: JString, revision: JString, value: JString) -> u8 {
    let (Some(key), Some(revision), Some(value)) = (unsafe { read_java_string(env, key) }, unsafe { read_java_string(env, revision) }, unsafe { read_java_string(env, value) }) else { return 0; };
    if value.len() > MAX_ENTRY_BYTES { return 0; }
    u8::from(cache().put(key, revision, value.into_bytes()))
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeGetDetail(env: JniEnv, _class: JObject, key: JString, revision: JString) -> JString {
    let (Some(key), Some(revision)) = (unsafe { read_java_string(env, key) }, unsafe { read_java_string(env, revision) }) else { return std::ptr::null_mut(); };
    // The JNI executor serializes cache operations, so keep the cache guard
    // while encoding the result instead of cloning up to 4 MiB of JSON bytes.
    let mut core = cache();
    let Some(bytes) = core.get_ref(&key, &revision) else { return std::ptr::null_mut(); };
    let Ok(value) = std::str::from_utf8(bytes) else { return std::ptr::null_mut(); };
    unsafe { new_java_string(env, value) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeGetDetailSize(env: JniEnv, _class: JObject, key: JString, revision: JString) -> i64 {
    let (Some(key), Some(revision)) = (unsafe { read_java_string(env, key) }, unsafe { read_java_string(env, revision) }) else { return -1; };
    cache().matching_entry_len(&key, &revision) as i64
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeGetDetailSmall(env: JniEnv, _class: JObject, key: JString, revision: JString, max_bytes: i64) -> JString {
    let (Some(key), Some(revision)) = (unsafe { read_java_string(env, key) }, unsafe { read_java_string(env, revision) }) else { return std::ptr::null_mut(); };
    let mut core = cache();
    let bytes = match core.get_ref_bounded(&key, &revision, max_bytes.max(0) as usize) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return std::ptr::null_mut(),
        Err(()) => return unsafe { new_java_string(env, "LARGE\n") },
    };
    let Ok(value) = std::str::from_utf8(bytes) else { return std::ptr::null_mut(); };
    unsafe { new_java_string(env, value) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativePutDetailBatch(env: JniEnv, _class: JObject, rows_json: JString) -> JString {
    let Some(rows_json) = (unsafe { read_java_string(env, rows_json) }) else { return std::ptr::null_mut(); };
    let encoded = put_detail_batch(&rows_json, &mut cache());
    encoded.map(|value| unsafe { new_java_string(env, &value) }).unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeGetDetailBatch(env: JniEnv, _class: JObject, rows_json: JString) -> JString {
    let Some(rows_json) = (unsafe { read_java_string(env, rows_json) }) else { return std::ptr::null_mut(); };
    let encoded = get_detail_batch(&rows_json, &mut cache());
    encoded.map(|value| unsafe { new_java_string(env, &value) }).unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativePutDetailBatchDirect(env: JniEnv, _class: JObject, rows_json: JByteArray) -> JByteArray {
    let Some(bytes) = (unsafe { read_java_byte_array(env, rows_json) }) else { return std::ptr::null_mut(); };
    let Ok(rows_json) = std::str::from_utf8(&bytes) else { return std::ptr::null_mut(); };
    let Some(encoded) = put_detail_batch_compact(rows_json, &mut cache()) else { return std::ptr::null_mut(); };
    unsafe { new_java_byte_array(env, encoded.as_bytes()) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeGetDetailBatchDirect(env: JniEnv, _class: JObject, rows_json: JByteArray) -> JByteArray {
    let Some(bytes) = (unsafe { read_java_byte_array(env, rows_json) }) else { return std::ptr::null_mut(); };
    let Ok(rows_json) = std::str::from_utf8(&bytes) else { return std::ptr::null_mut(); };
    let Some(encoded) = get_detail_batch_compact(rows_json, &mut cache()) else { return std::ptr::null_mut(); };
    unsafe { new_java_byte_array(env, encoded.as_bytes()) }
}


#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeRemoveDetailBatch(env: JniEnv, _class: JObject, keys_json: JString) -> JString {
    let Some(keys_json) = (unsafe { read_java_string(env, keys_json) }) else { return std::ptr::null_mut(); };
    if keys_json.len() > MAX_BATCH_BYTES { return std::ptr::null_mut(); }
    let Ok(serde_json::Value::Array(keys)) = serde_json::from_str::<serde_json::Value>(&keys_json) else { return std::ptr::null_mut(); };
    let mut core = cache();
    let results: Vec<bool> = keys.into_iter().map(|key| key.as_str().map(|key| core.remove(key)).unwrap_or(false)).collect();
    let Ok(encoded) = serde_json::to_string(&results) else { return std::ptr::null_mut(); };
    unsafe { new_java_string(env, &encoded) }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeRemoveDetail(env: JniEnv, _class: JObject, key: JString) -> u8 {
    let Some(key) = (unsafe { read_java_string(env, key) }) else { return 0; };
    u8::from(cache().remove(&key))
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeClear(_env: JniEnv, _class: JObject) {
    cache().clear();
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_shared_RustDataCorePlugin_nativeStats(env: JniEnv, _class: JObject) -> JString {
    unsafe { new_java_string(env, &encode_stats(cache().stats())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_direct_batch_uses_tuple_frames_and_returns_ordered_values() {
        let mut cache = DetailCache::new(4096);
        let input = r#"[["a","r1",{"title":"攻殻","sections":[1,2]}],["b","r2",{"title":"B"}]]"#;
        assert_eq!(serde_json::from_str::<Vec<bool>>(&put_detail_batch_compact(input, &mut cache).unwrap()).unwrap(), vec![true, true]);
        let lookup = r#"[["a","r1"],["missing","r"],["b","r2"]]"#;
        let result: serde_json::Value = serde_json::from_str(&get_detail_batch_compact(lookup, &mut cache).unwrap()).unwrap();
        assert_eq!(result[0]["title"], "攻殻");
        assert!(result[1].is_null());
        assert_eq!(result[2]["title"], "B");
        assert!(put_detail_batch_compact(r#"[["bad","r",[]]]"#, &mut cache).unwrap().contains("false"));
        assert!(get_detail_batch_compact("{}", &mut cache).is_none());
    }

    #[test]
    fn detail_batch_preserves_raw_json_and_reports_each_row() {
        let input = r#"[{"key":"a","revision":"r1","details":{"sections":[{"kind":"episodes","items":[{"title":"A \"quote\"","image":"https://example.test/é.png"}]}]}},null,{"key":"large","revision":"r1","details":{}}]"#;
        let mut cache = DetailCache::new(4096);
        let result: Vec<bool> = serde_json::from_str(&put_detail_batch(input, &mut cache).unwrap()).unwrap();
        assert_eq!(result, vec![true, false, true]);
        let cached = cache.get("a", "r1").unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&cached).unwrap();
        assert_eq!(parsed["sections"][0]["items"][0]["title"], "A \"quote\"");
        assert_eq!(parsed["sections"][0]["items"][0]["image"], "https://example.test/é.png");
    }

    #[test]
    fn detail_batch_read_scans_keys_without_materializing_json_values() {
        let mut cache = DetailCache::new(4096);
        cache.put("episode:\"id".into(), "rev:1".into(), br#"{"sections":[{"kind":"episodes"}]}"#.to_vec());
        let input = r#"[{"key":"episode:\"id","revision":"rev:1"},{"key":"episode:\"id","revision":"stale"},null]"#;
        let output: serde_json::Value = serde_json::from_str(&get_detail_batch(input, &mut cache).unwrap()).unwrap();
        assert_eq!(output[0]["key"], "episode:\"id");
        assert_eq!(output[0]["details"]["sections"][0]["kind"], "episodes");
        assert!(output[1].is_null());
        assert!(output[2].is_null());
        assert!(get_detail_batch("{}", &mut cache).is_none());
    }

    #[test]
    fn transfer_sanitizer_removes_device_paths_but_keeps_portable_images() {
        let input = r#"{"id":"1","thumbnailPath":"screenmark-db/series/x/.thumbnail.webp","localImageFiles":[{"fileName":".thumbnail.webp"}],"cachedDetails":{"image":"blob:old-session","poster":"data:image/webp;base64,abc"},"transferImages":{"cachedDetails.poster":"data:image/webp;base64,abc"}}"#;
        let output: serde_json::Value = serde_json::from_str(&sanitize_transfer_record(input).unwrap()).unwrap();
        assert!(output.get("thumbnailPath").is_none());
        assert!(output.get("localImageFiles").is_none());
        assert_eq!(output["cachedDetails"]["image"], "");
        assert_eq!(output["cachedDetails"]["poster"], "data:image/webp;base64,abc");
        assert_eq!(output["transferImages"]["cachedDetails.poster"], "data:image/webp;base64,abc");
        assert_eq!(sanitize_transfer_record("[]").unwrap(), "[]");
        assert_eq!(sanitize_transfer_record(r#"{"image":"BLOB:old-session"}"#).unwrap(), r#"{"image":""}"#);
        assert!(sanitize_transfer_record(&format!("{{\"title\":\"{}\"}}", "x".repeat(MAX_TRANSFER_BYTES))).is_none());
    }

    #[test]
    fn restore_patch_only_fills_empty_fields_and_preserves_existing_values() {
        let input = r#"[{"existing":{"favorite":false,"progress":0,"goal":12,"cachedDetails":{},"year":"2020"},"incoming":{"favorite":true,"progress":5,"goal":20,"cachedDetails":{"overview":"saved"},"year":"2024","ignored":"value"},"fields":["favorite","progress","goal","cachedDetails","year"]},{"existing":{"title":"Same"},"incoming":{"title":"Same"},"fields":["title"]}]"#;
        let output: serde_json::Value = serde_json::from_str(&plan_transfer_patches(input).unwrap()).unwrap();
        assert_eq!(output[0]["favorite"], true);
        assert_eq!(output[0]["progress"], 5);
        assert_eq!(output[0]["cachedDetails"]["overview"], "saved");
        assert!(output[0].get("year").is_none(), "existing non-empty fields are preserved");
        assert!(output[0].get("ignored").is_none());
        assert!(output[1].is_null());
        assert!(plan_transfer_patches("{}").is_none());
        assert!(plan_transfer_patches(&format!("{}", " ".repeat(MAX_TRANSFER_BYTES + 1))).is_none());
    }

    #[test]
    fn restore_patch_preserves_explicit_false_and_zero_values() {
        let input = r#"[{"existing":{"favorite":true,"progress":4,"goal":8},"incoming":{"favorite":false,"progress":0,"goal":0},"fields":["favorite","progress","goal"]}]"#;
        let output: serde_json::Value = serde_json::from_str(&plan_transfer_patches(input).unwrap()).unwrap();
        assert!(output[0].is_null());
    }

    #[test]
    fn enforces_byte_budget_and_fifo_eviction_without_touching_hits() {
        let mut cache = DetailCache::new(8);
        assert!(cache.put("a".into(), "1".into(), vec![1; 4]));
        assert!(cache.put("b".into(), "1".into(), vec![2; 4]));
        assert_eq!(cache.get("a", "1"), Some(vec![1; 4]));
        assert!(cache.put("c".into(), "1".into(), vec![3; 4]));
        assert_eq!(cache.get("a", "1"), None);
        assert_eq!(cache.get("b", "1"), Some(vec![2; 4]));
        assert_eq!(cache.get("c", "1"), Some(vec![3; 4]));
        assert_eq!(cache.stats(), CacheStats { budget_bytes: 8, used_bytes: 8, entries: 2, hits: 3, misses: 1, evictions: 1, rejected_oversize: 0 });
    }

    #[test]
    fn revision_mismatch_is_a_miss_and_never_returns_stale_data() {
        let mut cache = DetailCache::new(16);
        cache.put("show".into(), "fresh".into(), b"fresh-json".to_vec());
        assert_eq!(cache.get("show", "old"), None);
        assert_eq!(cache.get("show", "fresh"), Some(b"fresh-json".to_vec()));
    }

    #[test]
    fn matching_entry_len_is_revision_aware_without_changing_cache_stats() {
        let mut cache = DetailCache::new(1024);
        let payload = br#"{"a":1}"#;
        assert!(cache.put("one".into(), "r1".into(), payload.to_vec()));
        let before = cache.stats();
        assert_eq!(cache.matching_entry_len("one", "r1"), payload.len());
        assert_eq!(cache.matching_entry_len("one", "stale"), 0);
        assert_eq!(cache.stats(), before);
    }

    #[test]
    fn bounded_read_rejects_large_matching_entries_without_counting_a_hit() {
        let mut cache = DetailCache::new(1024);
        let value = br#"{"title":"bounded"}"#;
        assert!(cache.put("one".into(), "r1".into(), value.to_vec()));
        let before = cache.stats();
        assert!(cache.get_ref_bounded("one", "r1", value.len() - 1).is_err());
        assert_eq!(cache.stats(), before);
        assert_eq!(cache.get_ref_bounded("one", "r1", value.len()).unwrap(), Some(value.as_slice()));
        assert_eq!(cache.stats().hits, before.hits + 1);
    }

    #[test]
    fn borrowed_read_returns_cached_bytes_without_cloning_the_payload() {
        let mut cache = DetailCache::new(32);
        cache.put("show".into(), "r1".into(), b"{\"sections\":[]}".to_vec());
        assert_eq!(cache.get_ref("show", "r1"), Some(&b"{\"sections\":[]}"[..]));
        assert_eq!(cache.get_ref("show", "stale"), None);
        assert_eq!(cache.stats().hits, 1);
        assert_eq!(cache.stats().misses, 1);
    }

    #[test]
    fn rejects_oversized_entries_without_evicting_good_rows() {
        let mut cache = DetailCache::new(8);
        cache.put("kept".into(), "r1".into(), vec![1; 4]);
        assert!(!cache.put("large".into(), "r1".into(), vec![2; 9]));
        assert_eq!(cache.get("kept", "r1"), Some(vec![1; 4]));
        assert_eq!(cache.stats().rejected_oversize, 1);
    }

    #[test]
    fn budget_reduction_evicts_until_within_cap_and_zero_disables_cache() {
        let mut cache = DetailCache::new(12);
        cache.put("a".into(), "1".into(), vec![1; 4]);
        cache.put("b".into(), "1".into(), vec![2; 4]);
        cache.set_budget(4);
        assert_eq!(cache.stats().used_bytes, 4);
        assert!(cache.rows.capacity() <= 4);
        assert!(cache.order.capacity() <= 4);
        cache.set_budget(0);
        assert_eq!(cache.stats().used_bytes, 0);
        assert!(!cache.put("c".into(), "1".into(), vec![3]));
    }

    #[test]
    fn replacement_accounts_for_previous_bytes_and_revision() {
        let mut cache = DetailCache::new(10);
        cache.put("a".into(), "old".into(), vec![1; 4]);
        cache.put("a".into(), "new".into(), vec![2; 7]);
        assert_eq!(cache.stats().used_bytes, 7);
        assert_eq!(cache.get("a", "old"), None);
        assert_eq!(cache.get("a", "new"), Some(vec![2; 7]));
    }

    #[test]
    fn clear_resets_payload_but_preserves_cumulative_counters() {
        let mut cache = DetailCache::new(8);
        cache.put("a".into(), "r".into(), vec![1; 4]);
        cache.get("a", "r");
        cache.get("missing", "r");
        cache.clear();
        assert_eq!(cache.stats(), CacheStats { budget_bytes: 8, used_bytes: 0, entries: 0, hits: 1, misses: 1, evictions: 0, rejected_oversize: 0 });
        assert!(cache.rows.capacity() <= 1);
        assert!(cache.order.capacity() <= 1);
    }
}
