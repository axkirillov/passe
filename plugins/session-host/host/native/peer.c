#define _GNU_SOURCE
#include <node_api.h>
#include <signal.h>
#include <termios.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

static napi_value same_user(napi_env env, napi_callback_info info) {
  napi_value arg, result;
  size_t argc = 1;
  int fd = -1;
  uid_t uid = (uid_t)-1;
  if (napi_get_cb_info(env, info, &argc, &arg, NULL, NULL) == napi_ok && argc == 1 &&
      napi_get_value_int32(env, arg, &fd) == napi_ok && fd >= 0) {
#ifdef __linux__
    struct ucred peer;
    socklen_t len = sizeof(peer);
    if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &peer, &len) == 0 && len == sizeof(peer)) uid = peer.uid;
#elif defined(__APPLE__)
    gid_t gid;
    if (getpeereid(fd, &uid, &gid) != 0) uid = (uid_t)-1;
#else
#error Unsupported Unix peer credential API
#endif
  }
  napi_get_boolean(env, uid == geteuid(), &result);
  return result;
}

static napi_value stop_group(napi_env env, napi_callback_info info) {
  napi_value args[2], result;
  size_t argc = 2;
  int fd = -1, pid = -1;
  int sent = napi_get_cb_info(env, info, &argc, args, NULL, NULL) == napi_ok && argc == 2 &&
      napi_get_value_int32(env, args[0], &fd) == napi_ok && fd >= 0 &&
      napi_get_value_int32(env, args[1], &pid) == napi_ok && pid > 1 &&
      tcgetpgrp(fd) == pid && killpg(pid, SIGTERM) == 0;
  napi_get_boolean(env, sent, &result);
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "sameUser", NAPI_AUTO_LENGTH, same_user, NULL, &fn);
  napi_set_named_property(env, exports, "sameUser", fn);
  napi_create_function(env, "stopGroup", NAPI_AUTO_LENGTH, stop_group, NULL, &fn);
  napi_set_named_property(env, exports, "stopGroup", fn);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
