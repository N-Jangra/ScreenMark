use std::collections::{HashMap, VecDeque};

#[derive(Clone)]
struct Entry {
    bytes: Vec<u8>,
    tick: u64,
}

/// Bounded byte cache with O(1) lookup and least-recently-used eviction.
/// Images remain on disk; this cache holds only the requested in-memory working set.
pub struct ImageCache {
    rows: HashMap<String, Entry>,
    order: VecDeque<(String, u64)>,
    budget: usize,
    used: usize,
    clock: u64,
}

impl ImageCache {
    pub fn new(budget: usize) -> Self {
        Self {
            rows: HashMap::new(),
            order: VecDeque::new(),
            budget,
            used: 0,
            clock: 0,
        }
    }
    pub fn insert(&mut self, key: String, bytes: Vec<u8>) {
        if let Some(old) = self.rows.remove(&key) {
            self.used -= old.bytes.len();
        }
        if bytes.len() > self.budget {
            return;
        }
        while self.used + bytes.len() > self.budget {
            let Some((oldest, generation)) = self.order.pop_front() else {
                break;
            };
            if self
                .rows
                .get(&oldest)
                .is_some_and(|row| row.tick == generation)
            {
                if let Some(row) = self.rows.remove(&oldest) {
                    self.used -= row.bytes.len();
                }
            }
        }
        self.clock = self.clock.wrapping_add(1);
        self.used += bytes.len();
        self.rows.insert(
            key.clone(),
            Entry {
                bytes,
                tick: self.clock,
            },
        );
        self.order.push_back((key, self.clock));
        if self.order.len() > self.rows.len().saturating_mul(4).max(1024) {
            self.order = self
                .rows
                .iter()
                .map(|(key, row)| (key.clone(), row.tick))
                .collect();
        }
    }
    pub fn get(&mut self, key: &str) -> Option<&[u8]> {
        self.clock = self.clock.wrapping_add(1);
        let row_count = self.rows.len();
        self.rows.get_mut(key)?.tick = self.clock;
        self.order.push_back((key.to_owned(), self.clock));
        if self.order.len() > row_count.saturating_mul(4).max(1024) {
            self.order = self
                .rows
                .iter()
                .map(|(key, row)| (key.clone(), row.tick))
                .collect();
        }
        self.rows.get(key).map(|row| row.bytes.as_slice())
    }
    pub fn used(&self) -> usize {
        self.used
    }
    pub fn len(&self) -> usize {
        self.rows.len()
    }
    pub fn keys(&self) -> Vec<String> {
        self.rows.keys().cloned().collect()
    }
}

/// Keeps only the most recently hydrated detail records and caps their total bytes.
pub struct DetailCache {
    rows: HashMap<String, Entry>,
    order: VecDeque<(String, u64)>,
    budget: usize,
    used: usize,
    clock: u64,
}
impl DetailCache {
    pub fn new(budget: usize) -> Self {
        Self {
            rows: HashMap::new(),
            order: VecDeque::new(),
            budget,
            used: 0,
            clock: 0,
        }
    }
    pub fn put(&mut self, id: String, json: Vec<u8>) {
        self.clock += 1;
        let mut c = ImageCache {
            rows: std::mem::take(&mut self.rows),
            order: std::mem::take(&mut self.order),
            budget: self.budget,
            used: self.used,
            clock: self.clock,
        };
        c.insert(id, json);
        self.rows = c.rows;
        self.order = c.order;
        self.used = c.used;
        self.clock = c.clock;
    }
    pub fn touch(&mut self, id: &str) -> bool {
        self.clock += 1;
        if let Some(row) = self.rows.get_mut(id) {
            row.tick = self.clock;
        } else {
            return false;
        }
        self.order.push_back((id.to_owned(), self.clock));
        if self.order.len() > self.rows.len().saturating_mul(4).max(1024) {
            self.order = self
                .rows
                .iter()
                .map(|(key, row)| (key.clone(), row.tick))
                .collect();
        }
        true
    }
    pub fn used(&self) -> usize {
        self.used
    }
    pub fn len(&self) -> usize {
        self.rows.len()
    }
}

#[no_mangle]
pub extern "system" fn Java_com_cuemark_screenmark_rusttest_CacheBridge_cacheCreate(
    _env: *mut std::ffi::c_void,
    _class: *mut std::ffi::c_void,
    image_budget: i64,
    detail_budget: i64,
) -> i64 {
    Box::into_raw(Box::new((
        ImageCache::new(image_budget.max(0) as usize),
        DetailCache::new(detail_budget.max(0) as usize),
    ))) as i64
}
#[no_mangle]
pub extern "system" fn Java_com_cuemark_screenmark_rusttest_CacheBridge_cacheDestroy(
    _env: *mut std::ffi::c_void,
    _class: *mut std::ffi::c_void,
    handle: i64,
) {
    if handle != 0 {
        unsafe {
            drop(Box::from_raw(handle as *mut (ImageCache, DetailCache)));
        }
    }
}
#[no_mangle]
pub extern "system" fn Java_com_cuemark_screenmark_rusttest_CacheBridge_runWorkload(
    env: *mut std::ffi::c_void,
    _class: *mut std::ffi::c_void,
    handle: i64,
    image_count: i32,
    image_bytes: i32,
    details: i32,
    detail_bytes: i32,
    rounds: i32,
    touch_oldest: u8,
) -> *mut std::ffi::c_void {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let state = unsafe { &mut *(handle as *mut (ImageCache, DetailCache)) };
    let (images, detail_cache) = (&mut state.0, &mut state.1);
    let started = std::time::Instant::now();
    let image = vec![7u8; image_bytes.max(0) as usize];
    let detail = vec![11u8; detail_bytes.max(0) as usize];
    let mut hits = 0u64;
    for round in 0..rounds.max(0) {
        for i in 0..image_count.max(0) {
            let key = format!("poster-{i}");
            images.insert(key.clone(), image.clone());
            if images.get(&key).is_some() {
                hits += 1;
            }
        }
        for i in 0..details.max(0) {
            let key = format!("detail-{i}");
            detail_cache.put(key.clone(), detail.clone());
            if detail_cache.touch(&key) {
                hits += 1;
            }
        }
        if touch_oldest != 0 && round % 2 == 0 {
            for i in (image_count.max(0) * 3 / 4)..image_count.max(0) {
                let key = format!("poster-{i}");
                if images.get(&key).is_some() {
                    hits += 1;
                }
            }
        }
    }
    let elapsed = started.elapsed().as_secs_f64() * 1000.0;
    let report = format!("Rust cache run\nElapsed: {:.2} ms\nImage entries: {} / {} bytes\nDetail entries: {} / {} bytes\nCombined cached payload: {} bytes\nChecksum: {}", elapsed, images.len(), images.used(), detail_cache.len(), detail_cache.used(), images.used() + detail_cache.used(), hits);
    unsafe { jni_new_string(env, &report) }
}

unsafe fn jni_new_string(env: *mut std::ffi::c_void, value: &str) -> *mut std::ffi::c_void {
    #[repr(C)]
    struct JniTable {
        reserved: [*const std::ffi::c_void; 167],
        new_string_utf:
            unsafe extern "system" fn(*mut std::ffi::c_void, *const i8) -> *mut std::ffi::c_void,
    }
    #[repr(C)]
    struct JniEnv {
        functions: *const JniTable,
    }
    let functions = unsafe { (*(env as *mut JniEnv)).functions };
    let new_string = unsafe { (*functions).new_string_utf };
    let encoded = std::ffi::CString::new(value).unwrap();
    unsafe { new_string(env, encoded.as_ptr().cast()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn image_cache_is_byte_bounded_and_lru() {
        let mut c = ImageCache::new(8);
        c.insert("a".into(), vec![1; 4]);
        c.insert("b".into(), vec![2; 4]);
        assert!(c.get("a").is_some());
        c.insert("c".into(), vec![3; 4]);
        assert!(c.get("a").is_some());
        assert!(c.get("b").is_none());
        assert_eq!(c.used(), 8);
        assert_eq!(c.len(), 2);
    }
    #[test]
    fn oversized_item_is_not_cached() {
        let mut c = ImageCache::new(4);
        c.insert("x".into(), vec![0; 5]);
        assert_eq!(c.len(), 0);
    }
    #[test]
    fn details_are_evicted_by_recent_use() {
        let mut c = DetailCache::new(8);
        c.put("a".into(), vec![0; 4]);
        c.put("b".into(), vec![0; 4]);
        c.touch("a");
        c.put("c".into(), vec![0; 4]);
        assert!(c.touch("a"));
        assert!(!c.touch("b"));
        assert_eq!(c.used(), 8);
    }
}
