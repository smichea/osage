// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Linux test fixture. After libc successfully locks the specifically armed inode,
// stop the test region or park just its writer before returning control to the caller.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <limits.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

int flock(int fd, int operation) {
    int (*original)(int, int) = dlsym(RTLD_NEXT, "flock");
    if (original == NULL) _exit(125);
    int result = original(fd, operation);
    int saved = errno;
    const char *directory = getenv("OSAGE_STOP_WALKER_LOCK_DIR");
    if (result == 0 && (operation & LOCK_EX) && directory != NULL) {
        char arm[PATH_MAX];
        struct stat actual, expected;
        int n = snprintf(arm, sizeof(arm), "%s/arm-%ld", directory, (long)getpid());
        if (n > 0 && (size_t)n < sizeof(arm) && stat(arm, &expected) == 0 &&
            fstat(fd, &actual) == 0 && actual.st_dev == expected.st_dev &&
            actual.st_ino == expected.st_ino && unlink(arm) == 0) {
            // The crash oracle lets the gateway publish the already observed image,
            // while this writer (and its transaction lock) waits for process death.
            if (getenv("OSAGE_PARK_WALKER_WRITER") != NULL) {
                for (;;) pause();
            }
            raise(SIGSTOP);
        }
    }
    errno = saved;
    return result;
}
