// Leaves a note when a program loads it.
#include <windows.h>
#include <stdio.h>
#include <string.h>
BOOL WINAPI DllMain(HINSTANCE self, DWORD reason, LPVOID x) {
  if (reason == DLL_PROCESS_ATTACH) {
    char name[MAX_PATH], exe[MAX_PATH], out[3 * MAX_PATH]; DWORD n;
    GetModuleFileNameA(self, name, MAX_PATH); GetModuleFileNameA(NULL, exe, MAX_PATH);
    snprintf(out, sizeof out, "C:\\probe\\marks\\%s-%lu.txt", strrchr(name, '\\') + 1, GetCurrentProcessId());
    HANDLE f = CreateFileA(out, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
    if (f != INVALID_HANDLE_VALUE) { WriteFile(f, GetCommandLineA(), (DWORD)strlen(GetCommandLineA()), &n, NULL); CloseHandle(f); }
  }
  return TRUE;
}
__declspec(dllexport) void CALLBACK go(HWND w, HINSTANCE i, LPSTR s, int c) {}
