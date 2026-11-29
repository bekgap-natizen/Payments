Option Explicit
Dim shell, fs, root, cmd
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
root = fs.GetParentFolderName(WScript.ScriptFullName)
cmd = Chr(34) & root & "\python\pythonw.exe" & Chr(34) & " " & Chr(34) & root & "\server\server.py" & Chr(34) & " --payments"
shell.Run cmd, 0, False
