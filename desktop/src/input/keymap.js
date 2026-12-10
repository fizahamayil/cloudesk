/*
 * KeyboardEvent.code -> physical key on the host.
 *   win: [scan code (set 1), extended flag]   mac: virtual key code
 * Physical keys, not characters, so the host's own keyboard layout decides what each key types.
 */
const K = {};
const add = (code, scan, ext, mac) => { K[code] = { scan, ext: !!ext, mac }; };

// letters
[["A",0x1E,0],["B",0x30,11],["C",0x2E,8],["D",0x20,2],["E",0x12,14],["F",0x21,3],["G",0x22,5],["H",0x23,4],["I",0x17,34],
 ["J",0x24,38],["K",0x25,40],["L",0x26,37],["M",0x32,46],["N",0x31,45],["O",0x18,31],["P",0x19,35],["Q",0x10,12],["R",0x13,15],
 ["S",0x1F,1],["T",0x14,17],["U",0x16,32],["V",0x2F,9],["W",0x11,13],["X",0x2D,7],["Y",0x15,16],["Z",0x2C,6]]
  .forEach(([l, s, m]) => add("Key" + l, s, 0, m));
// top-row digits
[[1,0x02,18],[2,0x03,19],[3,0x04,20],[4,0x05,21],[5,0x06,23],[6,0x07,22],[7,0x08,26],[8,0x09,28],[9,0x0A,25],[0,0x0B,29]]
  .forEach(([d, s, m]) => add("Digit" + d, s, 0, m));
// function keys
[[1,0x3B,122],[2,0x3C,120],[3,0x3D,99],[4,0x3E,118],[5,0x3F,96],[6,0x40,97],[7,0x41,98],[8,0x42,100],[9,0x43,101],[10,0x44,109],[11,0x57,103],[12,0x58,111]]
  .forEach(([f, s, m]) => add("F" + f, s, 0, m));
// numpad
[[0,0x52,82],[1,0x4F,83],[2,0x50,84],[3,0x51,85],[4,0x4B,86],[5,0x4C,87],[6,0x4D,88],[7,0x47,89],[8,0x48,91],[9,0x49,92]]
  .forEach(([d, s, m]) => add("Numpad" + d, s, 0, m));
add("NumpadAdd", 0x4E, 0, 69); add("NumpadSubtract", 0x4A, 0, 78); add("NumpadMultiply", 0x37, 0, 67);
add("NumpadDivide", 0x35, 1, 75); add("NumpadDecimal", 0x53, 0, 65); add("NumpadEnter", 0x1C, 1, 76); add("NumLock", 0x45, 0, 71);
// editing and navigation
add("Enter", 0x1C, 0, 36); add("Escape", 0x01, 0, 53); add("Backspace", 0x0E, 0, 51); add("Tab", 0x0F, 0, 48); add("Space", 0x39, 0, 49);
add("ArrowUp", 0x48, 1, 126); add("ArrowDown", 0x50, 1, 125); add("ArrowLeft", 0x4B, 1, 123); add("ArrowRight", 0x4D, 1, 124);
add("Insert", 0x52, 1, 114); add("Delete", 0x53, 1, 117); add("Home", 0x47, 1, 115); add("End", 0x4F, 1, 119);
add("PageUp", 0x49, 1, 116); add("PageDown", 0x51, 1, 121); add("PrintScreen", 0x37, 1, 105); add("ScrollLock", 0x46, 0, 107);
add("ContextMenu", 0x5D, 1, 110); add("CapsLock", 0x3A, 0, 57);
// modifiers
add("ShiftLeft", 0x2A, 0, 56); add("ShiftRight", 0x36, 0, 60); add("ControlLeft", 0x1D, 0, 59); add("ControlRight", 0x1D, 1, 62);
add("AltLeft", 0x38, 0, 58); add("AltRight", 0x38, 1, 61); add("MetaLeft", 0x5B, 1, 55); add("MetaRight", 0x5C, 1, 54);
// punctuation
add("Minus", 0x0C, 0, 27); add("Equal", 0x0D, 0, 24); add("BracketLeft", 0x1A, 0, 33); add("BracketRight", 0x1B, 0, 30);
add("Backslash", 0x2B, 0, 42); add("Semicolon", 0x27, 0, 41); add("Quote", 0x28, 0, 39); add("Backquote", 0x29, 0, 50);
add("Comma", 0x33, 0, 43); add("Period", 0x34, 0, 47); add("Slash", 0x35, 0, 44); add("IntlBackslash", 0x56, 0, 10);

module.exports = K;
