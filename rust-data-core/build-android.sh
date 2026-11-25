#!/usr/bin/env bash
set -euo pipefail

crate_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_dir="$(cd "${crate_dir}/.." && pwd)"
ndk_version="${ANDROID_NDK_VERSION:-27.2.12479018}"
sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
ndk_root="${ANDROID_NDK_HOME:-${sdk_root}/ndk/${ndk_version}}"
toolchain="${ndk_root}/toolchains/llvm/prebuilt/linux-x86_64/bin"
target="aarch64-linux-android"

if [[ ! -x "${toolchain}/aarch64-linux-android24-clang" ]]; then
  echo "Android NDK r${ndk_version} not found at ${ndk_root}" >&2
  exit 2
fi

export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="${toolchain}/aarch64-linux-android24-clang"
cargo build --offline --manifest-path "${crate_dir}/Cargo.toml" --release --target "${target}"

destination="${app_dir}/android/app/src/main/jniLibs/arm64-v8a"
mkdir -p "${destination}"
cp "${crate_dir}/target/${target}/release/libcuemark_data_core.so" "${destination}/libcuemark_data_core.so"
echo "Built ScreenMark Rust data core for arm64-v8a."
