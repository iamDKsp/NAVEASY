import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteDisplayInfo, RemoteInputEvent } from '../shared/types';

export interface VirtualKeyMapping {
  vk: number;
  extended?: boolean;
}

const CODE_TO_VK: Record<string, VirtualKeyMapping> = {
  Backspace: { vk: 0x08 },
  Tab: { vk: 0x09 },
  Enter: { vk: 0x0d },
  NumpadEnter: { vk: 0x0d, extended: true },
  ShiftLeft: { vk: 0xa0 },
  ShiftRight: { vk: 0xa1, extended: true },
  ControlLeft: { vk: 0xa2 },
  ControlRight: { vk: 0xa3, extended: true },
  AltLeft: { vk: 0xa4 },
  AltRight: { vk: 0xa5, extended: true },
  Pause: { vk: 0x13 },
  CapsLock: { vk: 0x14 },
  Escape: { vk: 0x1b },
  Space: { vk: 0x20 },
  PageUp: { vk: 0x21, extended: true },
  PageDown: { vk: 0x22, extended: true },
  End: { vk: 0x23, extended: true },
  Home: { vk: 0x24, extended: true },
  ArrowLeft: { vk: 0x25, extended: true },
  ArrowUp: { vk: 0x26, extended: true },
  ArrowRight: { vk: 0x27, extended: true },
  ArrowDown: { vk: 0x28, extended: true },
  PrintScreen: { vk: 0x2c, extended: true },
  Insert: { vk: 0x2d, extended: true },
  Delete: { vk: 0x2e, extended: true },
  MetaLeft: { vk: 0x5b, extended: true },
  MetaRight: { vk: 0x5c, extended: true },
  ContextMenu: { vk: 0x5d, extended: true },
  NumLock: { vk: 0x90, extended: true },
  ScrollLock: { vk: 0x91 },
  Semicolon: { vk: 0xba },
  Equal: { vk: 0xbb },
  Comma: { vk: 0xbc },
  Minus: { vk: 0xbd },
  Period: { vk: 0xbe },
  Slash: { vk: 0xbf },
  Backquote: { vk: 0xc0 },
  BracketLeft: { vk: 0xdb },
  Backslash: { vk: 0xdc },
  BracketRight: { vk: 0xdd },
  Quote: { vk: 0xde },
  IntlBackslash: { vk: 0xe2 },
  IntlRo: { vk: 0xc1 },
  NumpadMultiply: { vk: 0x6a },
  NumpadAdd: { vk: 0x6b },
  NumpadSubtract: { vk: 0x6d },
  NumpadDecimal: { vk: 0x6e },
  NumpadDivide: { vk: 0x6f, extended: true },
};

// Letters A-Z
for (let i = 0; i < 26; i += 1) {
  const ch = String.fromCharCode(65 + i);
  CODE_TO_VK[`Key${ch}`] = { vk: 65 + i };
}

// Top-row digits 0-9 & Numpad 0-9
for (let i = 0; i <= 9; i += 1) {
  CODE_TO_VK[`Digit${i}`] = { vk: 0x30 + i };
  CODE_TO_VK[`Numpad${i}`] = { vk: 0x60 + i };
}

// Function keys F1-F12
for (let i = 1; i <= 12; i += 1) {
  CODE_TO_VK[`F${i}`] = { vk: 0x6f + i };
}

/**
 * Maps a DOM KeyboardEvent.code string to a Win32 Virtual-Key code & extended flag.
 */
export function codeToVirtualKey(code: string): VirtualKeyMapping | null {
  if (!code || typeof code !== 'string') return null;
  return CODE_TO_VK[code] ?? null;
}

/**
 * Inline PowerShell + C# Win32 SendInput + LockWorkStation + Low-Level Input Block bridge.
 * Runs as a single persistent background process per active remote session,
 * executing mouse, wheel, virtual-key, Unicode text, workstation lock, and optional
 * physical-only host input blocking (passing injected remote events cleanly) in <1ms.
 */
const WIN32_HELPER_PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class NavEasyWin32Input {
    private const int INPUT_MOUSE = 0;
    private const int INPUT_KEYBOARD = 1;

    private const uint MOUSEEVENTF_MOVE = 0x0001;
    private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    private const uint MOUSEEVENTF_LEFTUP = 0x0004;
    private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    private const uint MOUSEEVENTF_WHEEL = 0x0800;
    private const uint MOUSEEVENTF_HWHEEL = 0x1000;
    private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;

    private const int SM_XVIRTUALSCREEN = 76;
    private const int SM_YVIRTUALSCREEN = 77;
    private const int SM_CXVIRTUALSCREEN = 78;
    private const int SM_CYVIRTUALSCREEN = 79;

    private const uint WM_MOUSEWHEEL = 0x020A;
    private const uint WM_MOUSEHWHEEL = 0x020E;
    private const uint WM_QUIT = 0x0012;

    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const uint LLKHF_INJECTED = 0x00000010;
    private const uint LLMHF_INJECTED = 0x00000001;
    private const uint LLMHF_LOWER_IL_INJECTED = 0x00000002;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MSLLHOOKSTRUCT {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public int type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    private static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(POINT Point);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool LockWorkStation();

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    private static bool hasSavedHostCursor = false;
    private static int savedHostX = 0;
    private static int savedHostY = 0;
    private static long savedDownTick = 0;
    private static int activeButtonsMask = 0;
    private static int trackedModsMask = 0;

    private static int cachedVx = 0;
    private static int cachedVy = 0;
    private static int cachedVw = 1920;
    private static int cachedVh = 1080;
    private static long lastMetricsTick = 0;

    private static readonly int InputStructSize = Marshal.SizeOf(typeof(INPUT));

    private static readonly object hookLock = new object();
    private static volatile bool blockLocalInput = false;
    private static Thread hookThread = null;
    private static uint hookThreadId = 0;
    private static IntPtr kbHookHandle = IntPtr.Zero;
    private static IntPtr msHookHandle = IntPtr.Zero;
    private static HookProc kbDelegate = null;
    private static HookProc msDelegate = null;

    public static void InitDpi() {
        try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}
        RefreshVirtualScreenMetrics(true);
    }

    private static void RefreshVirtualScreenMetrics(bool force) {
        long now = Environment.TickCount & 0x7FFFFFFF;
        if (!force && lastMetricsTick != 0 && Math.Abs(now - lastMetricsTick) < 1000) {
            return;
        }
        cachedVx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        cachedVy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        cachedVw = Math.Max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
        cachedVh = Math.Max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));
        lastMetricsTick = now;
    }

    private static int TrackedBitForVk(ushort vk) {
        switch (vk) {
            case 0xA0: return 1 << 0; // LShift
            case 0xA1: return 1 << 1; // RShift
            case 0xA2: return 1 << 2; // LCtrl
            case 0xA3: return 1 << 3; // RCtrl
            case 0xA4: return 1 << 4; // LAlt
            case 0xA5: return 1 << 5; // RAlt
            case 0x5B: return 1 << 6; // LWin
            case 0x5C: return 1 << 7; // RWin
            default: return 0;
        }
    }

    private static bool IsVkPressedNow(ushort vk) {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    private static void SendRawVk(ushort vk, bool down, bool ext) {
        uint flags = 0;
        if (ext) flags |= KEYEVENTF_EXTENDEDKEY;
        if (!down) flags |= KEYEVENTF_KEYUP;
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].u.ki.wVk = vk;
        inp[0].u.ki.wScan = vk == 0xFF ? (ushort)0 : (ushort)MapVirtualKey(vk, 0);
        inp[0].u.ki.dwFlags = flags;
        SendInput(1, inp, InputStructSize);
    }

    private static void SendMenuMaskKey() {
        // Windows official mask trick: an unassigned VK down+up suppresses Start Menu / Alt menu activation
        // when releasing a stuck Win or Alt key.
        SendRawVk(0xFF, true, false);
        SendRawVk(0xFF, false, false);
    }

    public static void ReleaseStuckWinKeysSilent() {
        bool lwin = ((trackedModsMask & (1 << 6)) != 0) || IsVkPressedNow(0x5B);
        bool rwin = ((trackedModsMask & (1 << 7)) != 0) || IsVkPressedNow(0x5C);
        if (!lwin && !rwin) return;
        SendMenuMaskKey();
        if (lwin) {
            SendRawVk(0x5B, false, true);
            trackedModsMask &= ~(1 << 6);
        }
        if (rwin) {
            SendRawVk(0x5C, false, true);
            trackedModsMask &= ~(1 << 7);
        }
    }

    private static void SyncModifiersBeforeKeyDown(int modsBitmask, ushort incomingVk) {
        if (modsBitmask < 0) return;

        // Bit 8 = Meta (Win): ALWAYS heal stuck Win key (even if it became stuck before session!)
        if ((modsBitmask & 8) == 0 && incomingVk != 0x5B && incomingVk != 0x5C) {
            ReleaseStuckWinKeysSilent();
        }
        // Bit 2 = Ctrl: release any remotely-tracked Ctrl keys if controller reports Ctrl is not held
        if ((modsBitmask & 2) == 0 && incomingVk != 0xA2 && incomingVk != 0xA3 && incomingVk != 0x11) {
            if ((trackedModsMask & (1 << 2)) != 0) {
                SendRawVk(0xA2, false, false);
                trackedModsMask &= ~(1 << 2);
            }
            if ((trackedModsMask & (1 << 3)) != 0) {
                SendRawVk(0xA3, false, true);
                trackedModsMask &= ~(1 << 3);
            }
        }
        // Bit 4 = Alt: release any remotely-tracked Alt keys silently
        if ((modsBitmask & 4) == 0 && incomingVk != 0xA4 && incomingVk != 0xA5 && incomingVk != 0x12) {
            bool lalt = (trackedModsMask & (1 << 4)) != 0;
            bool ralt = (trackedModsMask & (1 << 5)) != 0;
            if (lalt || ralt) {
                SendMenuMaskKey();
                if (lalt) { SendRawVk(0xA4, false, false); trackedModsMask &= ~(1 << 4); }
                if (ralt) { SendRawVk(0xA5, false, true); trackedModsMask &= ~(1 << 5); }
            }
        }
        // Bit 1 = Shift: release any remotely-tracked Shift keys
        if ((modsBitmask & 1) == 0 && incomingVk != 0xA0 && incomingVk != 0xA1 && incomingVk != 0x10) {
            if ((trackedModsMask & (1 << 0)) != 0) {
                SendRawVk(0xA0, false, false);
                trackedModsMask &= ~(1 << 0);
            }
            if ((trackedModsMask & (1 << 1)) != 0) {
                SendRawVk(0xA1, false, true);
                trackedModsMask &= ~(1 << 1);
            }
        }
    }

    private static IntPtr KbHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0 && blockLocalInput) {
            KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            if ((info.flags & LLKHF_INJECTED) == 0) {
                bool isPause = info.vkCode == 0x13;
                bool isEmergencyU = info.vkCode == 0x55 &&
                    ((GetAsyncKeyState(0x11) & 0x8000) != 0) &&
                    ((GetAsyncKeyState(0x12) & 0x8000) != 0) &&
                    ((GetAsyncKeyState(0x10) & 0x8000) != 0);
                if (isPause || isEmergencyU) {
                    blockLocalInput = false;
                    try {
                        Console.Out.WriteLine("UNBLOCKED");
                        Console.Out.Flush();
                    } catch {}
                    uint tid = hookThreadId;
                    if (tid != 0) PostThreadMessage(tid, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
                    return CallNextHookEx(kbHookHandle, nCode, wParam, lParam);
                }
                return (IntPtr)1;
            }
        }
        return CallNextHookEx(kbHookHandle, nCode, wParam, lParam);
    }

    private static IntPtr MsHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0 && blockLocalInput) {
            MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
            if ((info.flags & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED)) == 0) {
                return (IntPtr)1;
            }
        }
        return CallNextHookEx(msHookHandle, nCode, wParam, lParam);
    }

    public static void SetBlockLocalInput(bool enabled) {
        lock (hookLock) {
            if (enabled) {
                blockLocalInput = true;
                if (hookThread != null && hookThread.IsAlive) return;
                kbDelegate = new HookProc(KbHookCallback);
                msDelegate = new HookProc(MsHookCallback);
                hookThread = new Thread(() => {
                    hookThreadId = GetCurrentThreadId();
                    IntPtr hMod = GetModuleHandle(null);
                    kbHookHandle = SetWindowsHookEx(WH_KEYBOARD_LL, kbDelegate, hMod, 0);
                    msHookHandle = SetWindowsHookEx(WH_MOUSE_LL, msDelegate, hMod, 0);
                    MSG msg;
                    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
                    }
                    if (kbHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(kbHookHandle); kbHookHandle = IntPtr.Zero; }
                    if (msHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(msHookHandle); msHookHandle = IntPtr.Zero; }
                    hookThreadId = 0;
                });
                hookThread.IsBackground = true;
                hookThread.Start();
            } else {
                blockLocalInput = false;
                uint tid = hookThreadId;
                if (tid != 0) {
                    PostThreadMessage(tid, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
                }
            }
        }
    }

    public static void DoLockWorkStation() {
        try { LockWorkStation(); } catch {}
    }

    public static void ReleaseModifiers() {
        bool needMask =
            ((trackedModsMask & ((1 << 4) | (1 << 5) | (1 << 6) | (1 << 7))) != 0) ||
            IsVkPressedNow(0x5B) ||
            IsVkPressedNow(0x5C) ||
            IsVkPressedNow(0xA4) ||
            IsVkPressedNow(0xA5);
        if (needMask) {
            SendMenuMaskKey();
        }
        ushort[] mods = new ushort[] { 0x5B, 0x5C, 0xA4, 0xA5, 0xA2, 0xA3, 0xA0, 0xA1 };
        foreach (ushort vk in mods) {
            int bit = TrackedBitForVk(vk);
            bool wasTracked = (trackedModsMask & bit) != 0;
            bool isDown = IsVkPressedNow(vk);
            if (wasTracked || isDown) {
                bool ext = (vk == 0xA1 || vk == 0xA3 || vk == 0xA5 || vk == 0x5B || vk == 0x5C);
                SendRawVk(vk, false, ext);
            }
        }
        trackedModsMask = 0;
    }

    public static void IndependentDown(int physX, int physY, int button) {
        if (activeButtonsMask == 0) {
            POINT pt;
            if (GetCursorPos(out pt)) {
                savedHostX = pt.X;
                savedHostY = pt.Y;
                hasSavedHostCursor = true;
                savedDownTick = DateTime.UtcNow.Ticks / 10000L;
            }
        }
        activeButtonsMask |= (1 << button);
        MoveAbs(physX, physY);
        MouseBtn(button, true);
    }

    public static void IndependentUp(int physX, int physY, int button) {
        MoveAbs(physX, physY);
        MouseBtn(button, false);
        activeButtonsMask &= ~(1 << button);
        if (activeButtonsMask == 0 && hasSavedHostCursor) {
            long elapsed = (DateTime.UtcNow.Ticks / 10000L) - savedDownTick;
            hasSavedHostCursor = false;
            if (elapsed <= 1200) {
                if (!SetCursorPos(savedHostX, savedHostY)) {
                    MoveAbs(savedHostX, savedHostY);
                }
            }
        }
    }

    public static void IndependentWheel(int physX, int physY, int dx, int dy) {
        POINT pt = new POINT { X = physX, Y = physY };
        IntPtr hwnd = WindowFromPoint(pt);
        if (hwnd == IntPtr.Zero) {
            Wheel(dx, dy);
            return;
        }
        IntPtr lParam = (IntPtr)((physY << 16) | (physX & 0xFFFF));
        if (dy != 0) {
            short delta = (short)Math.Max(-3600, Math.Min(3600, -dy));
            IntPtr wParam = (IntPtr)((delta << 16) & unchecked((int)0xFFFF0000));
            PostMessage(hwnd, WM_MOUSEWHEEL, wParam, lParam);
        }
        if (dx != 0) {
            short delta = (short)Math.Max(-3600, Math.Min(3600, dx));
            IntPtr wParam = (IntPtr)((delta << 16) & unchecked((int)0xFFFF0000));
            PostMessage(hwnd, WM_MOUSEHWHEEL, wParam, lParam);
        }
    }

    public static void MoveAbs(int physX, int physY) {
        RefreshVirtualScreenMetrics(false);
        int ax = (int)Math.Round(((double)(physX - cachedVx) * 65535.0) / Math.Max(1, cachedVw - 1));
        int ay = (int)Math.Round(((double)(physY - cachedVy) * 65535.0) / Math.Max(1, cachedVh - 1));
        if (ax < 0) ax = 0; if (ax > 65535) ax = 65535;
        if (ay < 0) ay = 0; if (ay > 65535) ay = 65535;
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].u.mi.dx = ax;
        inp[0].u.mi.dy = ay;
        inp[0].u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
        SendInput(1, inp, InputStructSize);
    }

    public static void MouseBtn(int button, bool down) {
        uint flag = 0;
        if (button == 0) flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
        else if (button == 2) flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
        else if (button == 1) flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
        if (flag == 0) return;
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].u.mi.dwFlags = flag;
        SendInput(1, inp, InputStructSize);
    }

    public static void Wheel(int dx, int dy) {
        if (dy != 0) {
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].u.mi.dwFlags = MOUSEEVENTF_WHEEL;
            inp[0].u.mi.mouseData = unchecked((uint)(-dy));
            SendInput(1, inp, InputStructSize);
        }
        if (dx != 0) {
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].u.mi.dwFlags = MOUSEEVENTF_HWHEEL;
            inp[0].u.mi.mouseData = unchecked((uint)(dx));
            SendInput(1, inp, InputStructSize);
        }
    }

    public static void KeyVk(ushort vk, bool down, bool ext, int modsBitmask) {
        if (down) {
            SyncModifiersBeforeKeyDown(modsBitmask, vk);
        }
        int bit = TrackedBitForVk(vk);
        if (bit != 0) {
            if (down) trackedModsMask |= bit;
            else trackedModsMask &= ~bit;
        }
        SendRawVk(vk, down, ext);
    }

    public static void TypeUnicode(string text) {
        if (string.IsNullOrEmpty(text)) return;
        ReleaseStuckWinKeysSilent();
        foreach (char ch in text) {
            INPUT[] inp = new INPUT[2];
            inp[0].type = INPUT_KEYBOARD;
            inp[0].u.ki.wScan = (ushort)ch;
            inp[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
            inp[1].type = INPUT_KEYBOARD;
            inp[1].u.ki.wScan = (ushort)ch;
            inp[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
            SendInput(2, inp, InputStructSize);
        }
    }

    public static void RunLoop() {
        try { Thread.CurrentThread.Priority = ThreadPriority.AboveNormal; } catch {}
        InitDpi();
        ReleaseStuckWinKeysSilent();
        Console.OutputEncoding = System.Text.Encoding.UTF8;
        Console.InputEncoding = System.Text.Encoding.UTF8;
        Console.Out.WriteLine("READY");
        Console.Out.Flush();

        string line;
        while ((line = Console.In.ReadLine()) != null) {
            if (line.Length == 0) continue;
            string[] parts = line.Split(new char[] { '|' }, 6);
            string cmd = parts[0];
            try {
                if (cmd == "M" && parts.Length >= 3) {
                    MoveAbs(int.Parse(parts[1]), int.Parse(parts[2]));
                } else if (cmd == "D" && parts.Length >= 2) {
                    MouseBtn(int.Parse(parts[1]), true);
                } else if (cmd == "U" && parts.Length >= 2) {
                    MouseBtn(int.Parse(parts[1]), false);
                } else if (cmd == "ID" && parts.Length >= 4) {
                    IndependentDown(int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]));
                } else if (cmd == "IU" && parts.Length >= 4) {
                    IndependentUp(int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]));
                } else if (cmd == "IW" && parts.Length >= 5) {
                    IndependentWheel(int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]), int.Parse(parts[4]));
                } else if (cmd == "W" && parts.Length >= 3) {
                    Wheel(int.Parse(parts[1]), int.Parse(parts[2]));
                } else if (cmd == "KD" && parts.Length >= 3) {
                    int mods = parts.Length >= 4 ? int.Parse(parts[3]) : -1;
                    KeyVk(ushort.Parse(parts[1]), true, parts[2] == "1", mods);
                } else if (cmd == "KU" && parts.Length >= 3) {
                    KeyVk(ushort.Parse(parts[1]), false, parts[2] == "1", -1);
                } else if (cmd == "LOCK") {
                    DoLockWorkStation();
                } else if (cmd == "REL") {
                    ReleaseModifiers();
                } else if (cmd == "BLK" && parts.Length >= 2) {
                    SetBlockLocalInput(parts[1] == "1");
                } else if (cmd == "T" && parts.Length >= 2) {
                    byte[] bytes = Convert.FromBase64String(parts[1]);
                    string txt = System.Text.Encoding.UTF8.GetString(bytes);
                    TypeUnicode(txt);
                }
            } catch {}
        }
        SetBlockLocalInput(false);
        ReleaseModifiers();
    }
}
"@
[NavEasyWin32Input]::RunLoop()
`;

export interface Win32InjectOptions {
  independentCursor?: boolean;
  onGhostMove?: (physX: number, physY: number) => void;
  onGhostClick?: () => void;
}

export interface DesktopPointerState {
  lastPhysX: number;
  lastPhysY: number;
  heldButtons: Set<number>;
}

/**
 * Pure planner for desktop mouse commands so Independent Cursor ("2nd pointer")
 * vs Direct Cursor behavior can be deterministically unit-tested.
 */
export function planDesktopPointerCommands(
  event: Extract<RemoteInputEvent, { t: 'mm' | 'md' | 'mu' | 'wh' }>,
  display: RemoteDisplayInfo,
  state: DesktopPointerState,
  independentCursor: boolean,
): {
  commands: string[];
  ghostMove?: { x: number; y: number };
  ghostClick?: boolean;
} {
  const physXFromNorm = (nx: number) => {
    const clamped = Math.max(0, Math.min(1, nx));
    return Math.round(
      display.physX + clamped * Math.max(1, display.physWidth - 1),
    );
  };
  const physYFromNorm = (ny: number) => {
    const clamped = Math.max(0, Math.min(1, ny));
    return Math.round(
      display.physY + clamped * Math.max(1, display.physHeight - 1),
    );
  };

  if (event.t === 'mm') {
    const px = physXFromNorm(event.x);
    const py = physYFromNorm(event.y);
    state.lastPhysX = px;
    state.lastPhysY = py;
    if (independentCursor) {
      // Hovering moves ONLY the floating pointer; dragging still moves Win32 cursor smoothly
      const commands = state.heldButtons.size > 0 ? [`M|${px}|${py}`] : [];
      return { commands, ghostMove: { x: px, y: py } };
    }
    return { commands: [`M|${px}|${py}`] };
  }

  if (event.t === 'md') {
    const px =
      typeof event.x === 'number' ? physXFromNorm(event.x) : state.lastPhysX;
    const py =
      typeof event.y === 'number' ? physYFromNorm(event.y) : state.lastPhysY;
    state.lastPhysX = px;
    state.lastPhysY = py;
    state.heldButtons.add(event.b);
    if (independentCursor) {
      return {
        commands: [`ID|${px}|${py}|${event.b}`],
        ghostMove: { x: px, y: py },
        ghostClick: true,
      };
    }
    const commands: string[] = [];
    if (typeof event.x === 'number' && typeof event.y === 'number') {
      commands.push(`M|${px}|${py}`);
    }
    commands.push(`D|${event.b}`);
    return { commands };
  }

  if (event.t === 'mu') {
    const px =
      typeof event.x === 'number' ? physXFromNorm(event.x) : state.lastPhysX;
    const py =
      typeof event.y === 'number' ? physYFromNorm(event.y) : state.lastPhysY;
    state.lastPhysX = px;
    state.lastPhysY = py;
    state.heldButtons.delete(event.b);
    if (independentCursor) {
      return {
        commands: [`IU|${px}|${py}|${event.b}`],
        ghostMove: { x: px, y: py },
      };
    }
    const commands: string[] = [];
    if (typeof event.x === 'number' && typeof event.y === 'number') {
      commands.push(`M|${px}|${py}`);
    }
    commands.push(`U|${event.b}`);
    return { commands };
  }

  // Wheel
  const dx = Math.max(-1200, Math.min(1200, Math.round(event.dx)));
  const dy = Math.max(-1200, Math.min(1200, Math.round(event.dy)));
  if (independentCursor) {
    return {
      commands: [`IW|${state.lastPhysX}|${state.lastPhysY}|${dx}|${dy}`],
    };
  }
  return { commands: [`W|${dx}|${dy}`] };
}

export class Win32InputController {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private pendingLines: string[] = [];
  private localInputBlocked = false;
  private emergencyUnblockListeners = new Set<() => void>();
  private pointerState: DesktopPointerState = {
    lastPhysX: 0,
    lastPhysY: 0,
    heldButtons: new Set<number>(),
  };

  onEmergencyUnblock(listener: () => void): () => void {
    this.emergencyUnblockListeners.add(listener);
    return () => {
      this.emergencyUnblockListeners.delete(listener);
    };
  }

  ensureStarted(): boolean {
    if (process.platform !== 'win32') return false;
    if (this.proc && !this.proc.killed) return true;

    const scriptHash = crypto
      .createHash('sha256')
      .update(WIN32_HELPER_PS_SCRIPT, 'utf8')
      .digest('hex')
      .slice(0, 12);
    const scriptPath = path.join(
      os.tmpdir(),
      `naveasy-win32-input-${scriptHash}.ps1`,
    );
    try {
      if (!fs.existsSync(scriptPath)) {
        fs.writeFileSync(scriptPath, WIN32_HELPER_PS_SCRIPT, {
          encoding: 'utf8',
          mode: 0o600,
        });
      }
    } catch {
      return false;
    }

    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        scriptPath,
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    this.proc = child;
    this.ready = false;

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (!this.ready && text.includes('READY')) {
        this.ready = true;
        const queued = this.pendingLines.splice(0, 64);
        for (const line of queued) {
          this.writeRaw(line);
        }
      }
      if (text.includes('UNBLOCKED')) {
        this.localInputBlocked = false;
        for (const fn of this.emergencyUnblockListeners) {
          try {
            fn();
          } catch {}
        }
      }
    });

    child.on('exit', () => {
      if (this.proc === child) {
        this.proc = null;
        this.ready = false;
        this.localInputBlocked = false;
        this.pendingLines = [];
      }
    });

    child.on('error', () => {
      if (this.proc === child) {
        this.proc = null;
        this.ready = false;
        this.localInputBlocked = false;
        this.pendingLines = [];
      }
    });

    return true;
  }

  private writeRaw(line: string): void {
    if (!this.proc || this.proc.killed || !this.proc.stdin.writable) return;
    if (!this.ready) {
      if (this.pendingLines.length < 64) {
        this.pendingLines.push(line);
      }
      return;
    }
    try {
      this.proc.stdin.write(`${line}\n`);
    } catch {
      // Ignore broken pipe
    }
  }

  setLocalInputBlocked(blocked: boolean): boolean {
    if (!this.ensureStarted()) return false;
    this.localInputBlocked = blocked;
    this.writeRaw(blocked ? 'BLK|1' : 'BLK|0');
    return true;
  }

  isLocalInputBlocked(): boolean {
    return this.localInputBlocked;
  }

  lockWorkstation(): boolean {
    if (!this.ensureStarted()) return false;
    this.writeRaw('LOCK');
    return true;
  }

  releaseModifiers(): void {
    if (this.proc && !this.proc.killed) {
      this.writeRaw('REL');
    }
  }

  private sendChord(keys: Array<[number, 0 | 1]>): void {
    for (const [vk, ext] of keys) {
      this.writeRaw(`KD|${vk}|${ext}`);
    }
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const [vk, ext] = keys[i];
      this.writeRaw(`KU|${vk}|${ext}`);
    }
  }

  inject(
    event: RemoteInputEvent,
    display: RemoteDisplayInfo,
    options?: Win32InjectOptions,
  ): boolean {
    if (!this.ensureStarted()) return false;

    const independentCursor = options?.independentCursor ?? false;

    if (
      event.t === 'mm' ||
      event.t === 'md' ||
      event.t === 'mu' ||
      event.t === 'wh'
    ) {
      const plan = planDesktopPointerCommands(
        event,
        display,
        this.pointerState,
        independentCursor,
      );
      if (plan.ghostMove) {
        options?.onGhostMove?.(plan.ghostMove.x, plan.ghostMove.y);
      }
      if (plan.ghostClick) {
        options?.onGhostClick?.();
      }
      for (const cmd of plan.commands) {
        this.writeRaw(cmd);
      }
      return true;
    }

    switch (event.t) {
      case 'rel': {
        this.writeRaw('REL');
        return true;
      }

      case 'kd':
      case 'ku': {
        const mapped = codeToVirtualKey(event.code);
        if (!mapped) {
          if (
            event.t === 'kd' &&
            typeof event.key === 'string' &&
            event.key.length === 1
          ) {
            const b64 = Buffer.from(event.key, 'utf8').toString('base64');
            this.writeRaw(`T|${b64}`);
            return true;
          }
          return false;
        }
        const cmd = event.t === 'kd' ? 'KD' : 'KU';
        if (event.t === 'kd' && typeof event.mods === 'number') {
          this.writeRaw(
            `${cmd}|${mapped.vk}|${mapped.extended ? '1' : '0'}|${event.mods}`,
          );
        } else {
          this.writeRaw(`${cmd}|${mapped.vk}|${mapped.extended ? '1' : '0'}`);
        }
        return true;
      }

      case 'txt': {
        if (!event.s) return false;
        const safeText = event.s.slice(0, 512);
        const b64 = Buffer.from(safeText, 'utf8').toString('base64');
        this.writeRaw(`T|${b64}`);
        return true;
      }

      case 'combo': {
        switch (event.combo) {
          case 'win':
            this.sendChord([[91, 1]]);
            return true;
          case 'ctrl+c':
            this.sendChord([
              [162, 0],
              [67, 0],
            ]);
            return true;
          case 'ctrl+v':
            this.sendChord([
              [162, 0],
              [86, 0],
            ]);
            return true;
          case 'ctrl+x':
            this.sendChord([
              [162, 0],
              [88, 0],
            ]);
            return true;
          case 'ctrl+a':
            this.sendChord([
              [162, 0],
              [65, 0],
            ]);
            return true;
          case 'ctrl+z':
            this.sendChord([
              [162, 0],
              [90, 0],
            ]);
            return true;
          case 'alt+tab':
            this.sendChord([
              [164, 0],
              [9, 0],
            ]);
            return true;
          case 'alt+f4':
            this.sendChord([
              [164, 0],
              [115, 0],
            ]);
            return true;
          case 'ctrl+shift+esc':
            this.sendChord([
              [162, 0],
              [160, 0],
              [27, 0],
            ]);
            return true;
          case 'win+d':
            this.sendChord([
              [91, 1],
              [68, 0],
            ]);
            return true;
          case 'win+r':
            this.sendChord([
              [91, 1],
              [82, 0],
            ]);
            return true;
          case 'win+e':
            this.sendChord([
              [91, 1],
              [69, 0],
            ]);
            return true;
          case 'win+l':
            this.writeRaw('LOCK');
            return true;
          case 'printscreen':
            this.sendChord([[44, 1]]);
            return true;
          case 'esc':
            this.sendChord([[27, 0]]);
            return true;
          case 'del':
            this.sendChord([[46, 1]]);
            return true;
          default:
            return false;
        }
      }

      default:
        return false;
    }
  }

  dispose(): void {
    if (this.proc) {
      try {
        if (this.localInputBlocked) {
          this.writeRaw('BLK|0');
        }
        this.writeRaw('REL');
      } catch {}
      try {
        this.proc.stdin.end();
      } catch {}
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    this.ready = false;
    this.localInputBlocked = false;
    this.pendingLines = [];
    this.pointerState.heldButtons.clear();
  }
}
