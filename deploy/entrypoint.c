/*
 * buptime container entrypoint.
 *
 * The runtime image is `scratch`, runs as non-root UID 65532, and has no
 * /bin/ping.  A raw ICMP socket therefore needs CAP_NET_RAW.  Docker's
 * `--cap-add=NET_RAW` only populates the bounding set for a non-root process;
 * it does not grant the capability to that process without file capabilities
 * or ambient capabilities.  This tiny wrapper carries `cap_net_raw+p` in the
 * image and promotes it to an ambient capability when the runtime's bounding
 * set allows it, then execs the real server.
 *
 * If the runtime drops NET_RAW from the bounding set, the wrapper still starts
 * the server normally; ping monitors then fail cleanly instead of the whole
 * container failing to exec.
 */
#define _GNU_SOURCE
#include <linux/capability.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>
#include <string.h>

#ifndef CAP_NET_RAW
#define CAP_NET_RAW 13
#endif

static void raise_ambient_net_raw(void) {
    struct __user_cap_header_struct hdr;
    struct __user_cap_data_struct data[2];
    const unsigned int bit = 1u << CAP_NET_RAW;

    memset(&hdr, 0, sizeof(hdr));
    memset(data, 0, sizeof(data));
    hdr.version = _LINUX_CAPABILITY_VERSION_3;
    if (syscall(SYS_capget, &hdr, data) != 0) return;
    if ((data[0].permitted & bit) == 0) return;

    data[0].inheritable |= bit;
    if (syscall(SYS_capset, &hdr, data) != 0) return;
    (void)prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_RAISE, CAP_NET_RAW, 0, 0);
}

int main(int argc, char **argv, char **envp) {
    static char app[] = "/app/buptime";
    raise_ambient_net_raw();
    if (argc > 0) argv[0] = app;
    execve(app, argv, envp);
    return 127;
}
