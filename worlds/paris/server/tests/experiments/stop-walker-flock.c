// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Linux test fixture. After libc successfully locks the specifically armed inode,
// stop the test region or park just its writer before returning control to the caller.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

// The backlog-crash fixture additionally arms home *before* acquiring the lock
// once B has offered its exact checkpoint. Neither process then owns the journal.
static const char receipt[] = "osage-walker-observed/1";

static int offer_present(const char *path) {
    int f = open(path, O_RDONLY);
    if (f < 0) return 0;
    char buf[sizeof(receipt)];
    ssize_t n = read(f, buf, sizeof(buf));
    close(f);
    return n == (ssize_t)sizeof(buf) && memcmp(buf, receipt, sizeof(buf)) == 0;
}

ssize_t write(int fd, const void *buf, size_t n) {
    ssize_t (*original)(int, const void *, size_t) = dlsym(RTLD_NEXT, "write");
    if (original == NULL) _exit(125);
    ssize_t result = original(fd, buf, n);
    int saved = errno;
    static unsigned int stopped;
    if (result >= (ssize_t)sizeof(receipt) && memcmp(buf, receipt, sizeof(receipt)) == 0 &&
        getenv("OSAGE_STOP_ON_WALKER_OFFER") != NULL && !__atomic_exchange_n(&stopped, 1, __ATOMIC_SEQ_CST)) raise(SIGSTOP);
    errno = saved;
    return result;
}

int flock(int fd, int operation) {
    int (*original)(int, int) = dlsym(RTLD_NEXT, "flock");
    if (original == NULL) _exit(125);
    const char *offer = getenv("OSAGE_STOP_WITH_WALKER_OFFER");
    int before = offer != NULL || getenv("OSAGE_STOP_BEFORE_WALKER_LOCK") != NULL;
    int result = before ? 0 : original(fd, operation);
    int saved = errno;
    const char *directory = getenv("OSAGE_STOP_WALKER_LOCK_DIR");
    if (result == 0 && (operation & LOCK_EX) && directory != NULL) {
        char arm[PATH_MAX];
        struct stat actual, expected;
        int n = snprintf(arm, sizeof(arm), "%s/arm-%ld", directory, (long)getpid());
        if (n > 0 && (size_t)n < sizeof(arm) && stat(arm, &expected) == 0 &&
            fstat(fd, &actual) == 0 && actual.st_dev == expected.st_dev &&
            actual.st_ino == expected.st_ino && (offer == NULL || offer_present(offer)) && unlink(arm) == 0) {
            // The crash oracle lets the gateway publish the already observed image,
            // while this writer (and its transaction lock) waits for process death.
            if (getenv("OSAGE_PARK_WALKER_WRITER") != NULL) {
                for (;;) pause();
            }
            raise(SIGSTOP);
        }
    }
    errno = saved;
    return before ? original(fd, operation) : result;
}
