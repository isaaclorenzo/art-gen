' Art Gen · arranca el motor sin ventana de consola.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = dir
sh.Run "cmd /c node """ & dir & "\server.mjs"" >> """ & sh.ExpandEnvironmentStrings("%TEMP%") & "\artgen-motor.log"" 2>&1", 0, False
