// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// XTest driver for a private X display. Operates only on the given client PID.
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/extensions/XTest.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>

int main(int argc, char** argv) {
    if (argc != 4) return 2;
    Display* display = XOpenDisplay(nullptr);
    if (!display) return 2;
    Window root, parent, *children = nullptr;
    unsigned count = 0;
    if (!XQueryTree(display, DefaultRootWindow(display), &root, &parent, &children, &count)) return 2;
    for (unsigned i = 0; i < count; ++i) {
        unsigned char* value = nullptr;
        unsigned long length = 0, left = 0;
        int format;
        Atom type;
        Window window = children[i];
        XGetWindowProperty(display, window, XInternAtom(display, "_NET_WM_PID", False), 0, 1, False,
                           XA_CARDINAL, &type, &format, &length, &left, &value);
        bool owned = value && length && *reinterpret_cast<unsigned long*>(value) == std::strtoul(argv[1], nullptr, 10);
        if (value) XFree(value);
        if (!owned) continue;
        XWindowAttributes attributes;
        XGetWindowAttributes(display, window, &attributes);
        if (attributes.map_state != IsViewable) continue;
        if (std::strcmp(argv[2], "prepare") == 0) {
            XResizeWindow(display, window, 400, 225);
            XSetInputFocus(display, window, RevertToParent, CurrentTime);
        } else {
            KeyCode key = XKeysymToKeycode(display, XStringToKeysym(argv[2]));
            if (!key || (std::strcmp(argv[3], "press") && std::strcmp(argv[3], "release"))) return 2;
            XTestFakeKeyEvent(display, key, !std::strcmp(argv[3], "press"), 0);
        }
        XSync(display, False);
        std::printf("0x%lx\n", window);
        return 0;
    }
    return 1;
}
