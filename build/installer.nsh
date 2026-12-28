; Adds "Edit with Wine Notepad" to the right-click menu for files and folders.
!macro AddMenuEntry CLASS LABEL
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad" "" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

; Uninstalls an earlier version that went by another name. Its data stays.
!macro RemoveOldApp ID
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "QuietUninstallString"
  ${If} $R0 != ""
    ExecWait $R0
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro AddMenuEntry "*" "Edit with Wine Notepad"
  !insertmacro AddMenuEntry "Directory" "Open in Wine Notepad"
  !insertmacro RemoveOldApp "3acf2666-4869-5a06-ba74-86d33d849576" ; Sublime Notepad 1.0.0
  !insertmacro RemoveOldApp "f22ce79f-21d3-5de3-901e-99886fc5449c" ; Wine 1.1.0
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\WineNotepad"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\WineNotepad"
!macroend
