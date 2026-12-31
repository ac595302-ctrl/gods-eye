// macOS: a light tap of the trackpad under the finger, through the system's own call. The person feels when a control
// reaches a step and when work that they started has ended, without a sound and without a look at the screen.
// The system decides whether it is felt: only with a finger on a trackpad that can tap, and only while "Force Click and
// haptic feedback" is on in System Settings. Without this file the app works the same (touch.cjs loads it if it is there).
#import <AppKit/AppKit.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
extern int napi_create_function(napi_env, const char *, size_t, napi_value (*)(napi_env, napi_callback_info), void *, napi_value *);
extern int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern int napi_get_value_int32(napi_env, napi_value, int32_t *);

/** tap(pattern): 0 general, 1 a step or an edge, 2 a new state. On the main thread of the app only. */
static napi_value tap(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value input = 0;
  int32_t pattern = 0;
  napi_get_cb_info(env, info, &count, &input, 0, 0);
  if (count) napi_get_value_int32(env, input, &pattern);
  if (![NSThread isMainThread]) return 0;
  @autoreleasepool {
    [[NSHapticFeedbackManager defaultPerformer] performFeedbackPattern:pattern == 1 ? NSHapticFeedbackPatternAlignment : pattern == 2 ? NSHapticFeedbackPatternLevelChange : NSHapticFeedbackPatternGeneric
                                                        performanceTime:NSHapticFeedbackPerformanceTimeNow];
  }
  return 0;
}

napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value call = 0;
  (void)exports;
  napi_create_function(env, "tap", 3, tap, 0, &call);
  return call;
}
