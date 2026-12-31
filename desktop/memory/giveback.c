// macOS: memory that the JavaScript engine frees really goes back to the system.
//
// The engine locks the pages it frees (no access) and then asks the system to drop them (madvise, MADV_FREE_REUSABLE).
// macOS refuses that for locked pages (EPERM), and pages that it had already compressed or swapped stay on the process's
// account for good. The installed server stood at 1,216 MB with 179 MB of live data: 784 MB were such pages (22 Dec 2026).
// Same test on a clean Mac: 173 MB of objects dropped, 3 MB live, 178 MB still counted; with this file 16 MB.
//
// The engine's own call to `madvise` goes through `drop_pages`. Pages that are locked at that moment get a new, empty
// mapping in the same place; where the system lets every page become executable (some Intel Macs), they are unlocked for
// the request. The engine has just given these pages up, so nobody else uses them, and it unlocks them again before it
// writes there, exactly as before. Left alone: pages that are readable, pages of other owners than the engine (their tag),
// and areas for compiled code (only those may become executable; a new mapping would take that right away).
// Without this file the app works the same and only keeps more memory: boot.cjs loads it if it is there.
#include <errno.h>
#include <mach-o/dyld.h>
#include <mach-o/loader.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <stdatomic.h>
#include <stdint.h>
#include <string.h>
#include <sys/mman.h>

#define ENGINE_TAG 255
static _Atomic uint64_t given_back, unlocked, left_alone;

/** Locked pages of the engine that hold something. The short form of the question: the long one counts every page of the
 * whole area, which can be a gigabyte. An area for code that was never used holds nothing and is not touched. */
static int engine_locked_pages(void *at, size_t length) {
  mach_vm_address_t start = (mach_vm_address_t)at;
  mach_vm_size_t size = 0;
  natural_t depth = 0;
  vm_region_submap_short_info_data_64_t info;
  mach_msg_type_number_t count = VM_REGION_SUBMAP_SHORT_INFO_COUNT_64;
  integer_t held = 0, users = 0;
  if (mach_vm_region_recurse(mach_task_self(), &start, &size, &depth, (vm_region_recurse_info_t)&info, &count)) return 0;
  if (start > (mach_vm_address_t)at || start + size < (mach_vm_address_t)at + length) return 0;
  if (info.protection != VM_PROT_NONE || info.user_tag != ENGINE_TAG || info.is_submap) return 0;
  return !mach_vm_page_query(mach_task_self(), (mach_vm_address_t)at, &held, &users) && held;
}

/** Whether locked pages may become executable: an area for compiled code, or a system that allows it everywhere. */
static int for_code(void *at) {
  if (mprotect(at, vm_page_size, PROT_READ | PROT_WRITE | PROT_EXEC)) return 0;
  mprotect(at, vm_page_size, PROT_NONE);
  return 1;
}

static int drop_pages(void *at, size_t length, int advice) {
  if (advice != MADV_FREE_REUSABLE || (((uintptr_t)at | length) & (vm_page_size - 1)) || !length) return madvise(at, length, advice);
  if (engine_locked_pages(at, length)) {
    if (!for_code(at)) {
      if (mmap(at, length, PROT_NONE, MAP_PRIVATE | MAP_ANON | MAP_FIXED | MAP_NORESERVE, VM_MAKE_TAG(ENGINE_TAG), 0) != MAP_FAILED) {
        atomic_fetch_add_explicit(&given_back, length, memory_order_relaxed);
        return 0;
      }
    } else if (!mprotect(at, length, PROT_READ | PROT_WRITE)) {
      // The mapping stays: unlock, drop, lock again.
      int dropped = madvise(at, length, advice);
      mprotect(at, length, PROT_NONE);
      if (!dropped) { atomic_fetch_add_explicit(&unlocked, length, memory_order_relaxed); return 0; }
    }
  }
  atomic_fetch_add_explicit(&left_alone, length, memory_order_relaxed);
  return madvise(at, length, advice);
}

/** Points the image's own reference to `madvise` at `drop_pages`. Returns how many were changed. */
static int redirect(const struct mach_header_64 *image, intptr_t slide) {
  int changed = 0;
  const struct load_command *command = (const void *)(image + 1);
  for (uint32_t i = 0; i < image->ncmds; i++, command = (const void *)((const char *)command + command->cmdsize)) {
    if (command->cmd != LC_SEGMENT_64) continue;
    const struct segment_command_64 *segment = (const void *)command;
    if (strncmp(segment->segname, "__DATA", 6)) continue;
    const struct section_64 *section = (const void *)(segment + 1);
    for (uint32_t j = 0; j < segment->nsects; j++, section++) {
      uint32_t type = section->flags & SECTION_TYPE;
      if (type != S_NON_LAZY_SYMBOL_POINTERS && type != S_LAZY_SYMBOL_POINTERS) continue;
      void **slot = (void **)(section->addr + slide);
      for (uint64_t k = 0; k < section->size / sizeof(void *); k++) {
        if (slot[k] != (void *)madvise) continue;
        vm_address_t page = (vm_address_t)&slot[k] & ~(vm_address_t)(vm_page_size - 1);
        if (vm_protect(mach_task_self(), page, vm_page_size, 0, VM_PROT_READ | VM_PROT_WRITE | VM_PROT_COPY)) continue;
        slot[k] = (void *)drop_pages;
        vm_protect(mach_task_self(), page, vm_page_size, 0, VM_PROT_READ | (strncmp(segment->segname, "__DATA_CONST", 12) ? VM_PROT_WRITE : 0));
        changed++;
      }
    }
  }
  return changed;
}

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
extern int napi_create_function(napi_env, const char *, size_t, napi_value (*)(napi_env, napi_callback_info), void *, napi_value *);
extern int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern int napi_create_double(napi_env, double, napi_value *);
extern int napi_create_object(napi_env, napi_value *);

static int slots;
static napi_value number(napi_env env, double value) { napi_value result = 0; napi_create_double(env, value, &result); return result; }

/** stats() → { slots, givenBack, unlocked, leftAlone, footprint }, in bytes. `footprint` is what the system counts for this process. */
static napi_value stats(napi_env env, napi_callback_info info) {
  napi_value result = 0;
  task_vm_info_data_t vm;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  (void)info;
  napi_create_object(env, &result);
  napi_set_named_property(env, result, "slots", number(env, slots));
  napi_set_named_property(env, result, "givenBack", number(env, (double)atomic_load(&given_back)));
  napi_set_named_property(env, result, "unlocked", number(env, (double)atomic_load(&unlocked)));
  napi_set_named_property(env, result, "leftAlone", number(env, (double)atomic_load(&left_alone)));
  napi_set_named_property(env, result, "footprint", number(env, task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&vm, &count) ? 0 : (double)vm.phys_footprint));
  return result;
}

napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value call = 0;
  if (!slots) for (uint32_t i = 0; i < _dyld_image_count(); i++) {
    const char *name = _dyld_get_image_name(i), *file = name ? strrchr(name, '/') : 0;
    // The engine lives in the framework of the app, or in the program itself.
    if (i && (!file || strcmp(file, "/Electron Framework"))) continue;
    slots += redirect((const void *)_dyld_get_image_header(i), _dyld_get_image_vmaddr_slide(i));
  }
  napi_create_function(env, "stats", 5, stats, 0, &call);
  napi_set_named_property(env, exports, "stats", call);
  return exports;
}
