' Unsichtbarer Wrapper: startet launcher.ps1 ohne Konsolenfenster.
' Wird von der Windows-Dateizuordnung mit dem PDF-Pfad als Argument aufgerufen.
Dim sh, fso, dir, args
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
args = ""
If WScript.Arguments.Count > 0 Then args = " """ & WScript.Arguments(0) & """"
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\launcher.ps1""" & args, 0, False
