; Ledge Desktop now carries the notch: the old « Ledge » app (per-user install under %LOCALAPPDATA%\Ledge) is stopped
; and uninstalled first, so a single notch and a single launch-at-login entry remain. Its own uninstaller removes its
; Run entry. With `_?=` the uninstaller runs in place, so ExecWait really waits for it, but it cannot delete itself:
; the hook removes it and the folder afterwards.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Ledge\uninstall.exe" 0 ledge_old_app_done
    ; nsExec leaves its exit code on the stack: take it without clobbering $0, which the installer may hold.
    Push $0
    nsExec::Exec 'taskkill /F /IM ledge-overlay.exe'
    Pop $0
    Pop $0
    ExecWait '"$LOCALAPPDATA\Ledge\uninstall.exe" /S _?=$LOCALAPPDATA\Ledge'
    Delete "$LOCALAPPDATA\Ledge\uninstall.exe"
    RMDir "$LOCALAPPDATA\Ledge"
  ledge_old_app_done:
  ; The runtime a previous install left in the install folder goes before this one writes its files: Tauri's install only
  ; adds files, so the normal installer over the « sans WSL » one would keep the runtime (and that install would still
  ; read as « sans WSL »), and an update would mix two versions' runtimes. Nothing runs from this folder: Desktop runs
  ; its copies under $LOCALAPPDATA\${BUNDLEID}\runtime, which stay. Desktop is closed first, as it may be copying it.
  StrCmp $INSTDIR "" ledge_runtime_cleared
  ; Only a runtime Ledge wrote (its stamp, runtime\core\BUILD): the person may have chosen a folder that holds their own.
  IfFileExists "$INSTDIR\runtime\core\BUILD" 0 ledge_runtime_cleared
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    RMDir /r "$INSTDIR\runtime"
  ledge_runtime_cleared:
!macroend

; Uninstalling Ledge also removes its launch at login: the Run entry tauri-plugin-autostart writes under the product
; name, the Task Manager's on/off flag beside it, and the marker that says the default was applied, so a later install
; starts with launch at login on again. The record of the last version run goes too, so the folder can be removed.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
  Delete "$APPDATA\${BUNDLEID}\autostart-default"
  Delete "$APPDATA\${BUNDLEID}\last-version"
  RMDir "$APPDATA\${BUNDLEID}"
!macroend

; Uninstalling Ledge Desktop in native mode (no WSL) also ends what it ran from its runtime copies under
; $LOCALAPPDATA\${BUNDLEID}\runtime: the agents' hooks go first (they name a node.exe about to vanish, and every agent
; event would fail on it), then every node.exe under that folder stops (the daemon, the pane host, and the agents in
; Ledge with it). Desktop is closed first: its supervisor would start the daemon again.
; Only when the person uninstalls. Not during an update: Tauri runs this uninstaller with /UPDATE, if at all. Not when
; an installer of another version runs it (« uninstall before installing », the default for a newer version): that one
; runs it in place (`_?=` with the install folder, so $EXEDIR is $INSTDIR), while Windows' « Apps » runs a copy NSIS
; makes in %TEMP%. The new Desktop then moves the daemon to its build and its setup puts the hooks on it, and the agents
; outlive the install as they outlive an update. In WSL mode there is no runtime folder, and nothing here runs.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    IfFileExists "$LOCALAPPDATA\${BUNDLEID}\runtime\core-*" 0 ledge_runtime_done
    StrCmp $EXEDIR $INSTDIR ledge_runtime_done
      !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
      Push $0
      Push $1
      ; A finished copy (it holds .complete) runs `ledge uninstall`, which removes Ledge's hooks whatever path they name.
      FindFirst $0 $1 "$LOCALAPPDATA\${BUNDLEID}\runtime\core-*"
      ledge_runtime_find:
        StrCmp $1 "" ledge_runtime_found
        IfFileExists "$LOCALAPPDATA\${BUNDLEID}\runtime\$1\.complete" ledge_runtime_found
        FindNext $0 $1
        Goto ledge_runtime_find
      ledge_runtime_found:
      FindClose $0
      StrCmp $1 "" ledge_runtime_stop
        nsExec::Exec '"$LOCALAPPDATA\${BUNDLEID}\runtime\$1\node.exe" "$LOCALAPPDATA\${BUNDLEID}\runtime\$1\ledge\dist\cli\index.js" uninstall'
        Pop $1
      ledge_runtime_stop:
      ; Only a node.exe whose own path lies under the runtime folder: never another Node on the PC. The 64-bit PowerShell
      ; (Sysnative, from this 32-bit uninstaller): a 32-bit one cannot read a 64-bit process's path.
      StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      IfFileExists $0 +2
        StrCpy $0 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
      nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "$$r = ($$env:LOCALAPPDATA + '\${BUNDLEID}\runtime\').ToLower(); Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.ToLower().StartsWith($$r) } | Stop-Process -Force -ErrorAction SilentlyContinue"`
      Pop $1
      Pop $1
      Pop $0
    ledge_runtime_done:
  ${EndIf}
!macroend
