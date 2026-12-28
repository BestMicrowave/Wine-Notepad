; A program that is only just closing, or a virus scanner, can hold its file for a moment.
; Tries for five seconds, and then leaves the error flag set.
!macro DeleteHeld FILE
  Push $R9
  StrCpy $R9 0
  ${do}
    ClearErrors
    Delete "${FILE}"
    ${ifNot} ${Errors} ; which also clears the flag
      ${exitDo}
    ${endIf}
    ${if} $R9 >= 50
      SetErrors
      ${exitDo}
    ${endIf}
    Sleep 100
    IntOp $R9 $R9 + 1
  ${loop}
  Pop $R9
!macroend

; Documents saved in the app's folder must outlive the app. RemoveAppFiles deletes the files
; that were installed, and then each folder only if it is empty.
!include "app-files.nsh"

!macro customRemoveFiles
  SetOutPath $TEMP ; a folder in use can't be removed
  !insertmacro DeleteHeld "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${if} ${Errors} ; still running, so nothing is removed
    Abort "$(appCannotBeClosed)"
  ${endIf}
  !insertmacro RemoveAppFiles "$INSTDIR"
  ${ifNot} ${isUpdated}
  ${andIf} ${FileExists} "$INSTDIR\*.*"
    MessageBox MB_OK|MB_ICONINFORMATION "Files that aren't part of ${PRODUCT_NAME} are still in $INSTDIR." /SD IDOK
  ${endIf}
!macroend

; Up to 0.1.5, uninstalling deleted the whole folder, and an update starts by uninstalling.
; Without this entry the update skips that, and installs over the old files instead.
!macro SkipOldUninstaller ROOT
  ReadRegStr $R0 ${ROOT} "${INSTALL_REGISTRY_KEY}" "KeepsDocuments"
  ${if} $R0 == ""
    ReadRegStr $R0 ${ROOT} "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${if} $R0 != ""
      StrCpy $oldFolder $R0
      DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ${endIf}
  ${endIf}
!macroend

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Var oldFolder
    Section "-Keep documents" ; runs before the section that installs
      !insertmacro SkipOldUninstaller HKLM
      !insertmacro SkipOldUninstaller HKCU
    SectionEnd
  !endif
!macroend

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
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepsDocuments" "1"
  ${if} $oldFolder != ""
  ${andIf} $oldFolder != $INSTDIR
    !insertmacro RemoveAppFiles "$oldFolder"
  ${endIf}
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
