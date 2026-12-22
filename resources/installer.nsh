; Always install for the current user only, without asking.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The recording engine needs Microsoft's Visual C++ runtime, version 14.40 or newer. Most gaming PCs have it.
; The GPL does not allow shipping Microsoft's files with the app, so if the runtime is missing or old,
; this offers to fetch Microsoft's own installer. Windows then asks for permission; Clipline itself needs none.

; Gives the 40 of version 14.40, or 0 if there is none. Looks at the file that the engine loads, because PCs differ in
; where the registry notes the version. This installer is a 32-bit program, for which System32 is called "Sysnative".
!macro readRuntimeVersion RESULT
  ClearErrors
  GetDLLVersion "$WINDIR\Sysnative\msvcp140.dll" ${RESULT} $R9
  ${If} ${Errors}
    StrCpy ${RESULT} 0
  ${Else}
    IntOp ${RESULT} ${RESULT} & 0xFFFF
  ${EndIf}
!macroend

!macro customInstall
  ${IfNot} ${Silent}
    !insertmacro readRuntimeVersion $0
    ${If} $0 < 40
    ${AndIf} ${Cmd} `MessageBox MB_YESNO|MB_ICONINFORMATION "Clipline needs a free Microsoft component to record: the Visual C++ Redistributable. It is missing or out of date on this PC.$\r$\n$\r$\nDownload it from Microsoft and install it now? Windows will ask for your permission." IDYES`
      StrCpy $2 0
      inetc::get /CAPTION "Downloading from Microsoft" "https://aka.ms/vs/17/release/vc_redist.x64.exe" "$PLUGINSDIR\vc_redist.x64.exe" /END
      Pop $1
      ${If} $1 == "OK"
        ExecWait '"$PLUGINSDIR\vc_redist.x64.exe" /install /passive /norestart' $2
      ${EndIf}
      !insertmacro readRuntimeVersion $0
      ; 3010 means: installed, but another program was using the old files.
      ${If} $2 = 3010
        MessageBox MB_OK|MB_ICONINFORMATION "The Microsoft component is installed. Restart your PC before you use Clipline."
      ${ElseIf} $0 < 40
        MessageBox MB_OK|MB_ICONEXCLAMATION "The Microsoft component was not installed, so Clipline cannot record yet.$\r$\n$\r$\nTo try again, open this installer once more. You can also get the component yourself from https://aka.ms/vs/17/release/vc_redist.x64.exe"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Removes the entry that opens the app at sign-in (see src/main/system/loginItem.ts). Installing a new version runs this
; as well, and has to leave it alone.
!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${EndIf}
!macroend
