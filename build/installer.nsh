; Adds "Edit with Wine Notepad" to the right-click menu for files and folders.
!macro AddMenuEntry CLASS LABEL
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad" "" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\WineNotepad\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

; Offers the app for a file type, under "Open with" and in Settings > Default apps.
; Windows leaves the choice of default to the user.
!macro AddFileType EXT
  WriteRegStr HKCU "Software\Classes\${EXT}\OpenWithProgids" "WineNotepad.Text" ""
  WriteRegStr HKCU "Software\WineNotepad\Capabilities\FileAssociations" "${EXT}" "WineNotepad.Text"
!macroend

; Uninstalls the app with this ID, if it is installed. Its data stays.
!macro RemoveOldApp ID
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}" "QuietUninstallString"
  ${If} $R0 != ""
    ExecWait $R0
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro AddMenuEntry "*" "Edit with Wine Notepad"
  !insertmacro AddMenuEntry "Directory" "Open in Wine Notepad"
  WriteRegStr HKCU "Software\Classes\WineNotepad.Text" "" "Text Document"
  WriteRegStr HKCU "Software\Classes\WineNotepad.Text\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\WineNotepad.Text\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\WineNotepad\Capabilities" "ApplicationName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\WineNotepad\Capabilities" "ApplicationDescription" "A text editor and notepad"
  !insertmacro AddFileType ".txt"
  !insertmacro AddFileType ".md"
  !insertmacro AddFileType ".log"
  WriteRegStr HKCU "Software\RegisteredApplications" "${PRODUCT_NAME}" "Software\WineNotepad\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)' ; tells Explorer
  !insertmacro RemoveOldApp "3acf2666-4869-5a06-ba74-86d33d849576"
  !insertmacro RemoveOldApp "f22ce79f-21d3-5de3-901e-99886fc5449c"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\WineNotepad"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\WineNotepad"
  ; An update runs this too, and must not disturb the user's choice of default app.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\RegisteredApplications" "${PRODUCT_NAME}"
    DeleteRegKey HKCU "Software\WineNotepad"
    DeleteRegKey HKCU "Software\Classes\WineNotepad.Text"
    DeleteRegValue HKCU "Software\Classes\.txt\OpenWithProgids" "WineNotepad.Text"
    DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "WineNotepad.Text"
    DeleteRegValue HKCU "Software\Classes\.log\OpenWithProgids" "WineNotepad.Text"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
