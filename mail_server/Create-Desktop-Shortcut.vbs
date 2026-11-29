Option Explicit
Dim sh, fs, root, dest, name, link, silent, tempLink, finalLink
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
root = fs.GetParentFolderName(WScript.ScriptFullName)
silent = False
If WScript.Arguments.Count > 0 Then silent = (WScript.Arguments(0) = "--silent")
name = ChrW(&H412) & ChrW(&H41E) & ChrW(&H41B) & ChrW(&H41C) & ChrW(&H410) & ChrW(&H41A) & ChrW(&H421) & " " & ChrW(&H41F) & ChrW(&H43B) & ChrW(&H430) & ChrW(&H442) & ChrW(&H435) & ChrW(&H436) & ChrW(&H438)
dest = sh.SpecialFolders("Desktop")
If Not fs.FileExists(root & "\Payments.vbs") Then WScript.Quit 1
If Not fs.FileExists(root & "\VOLMAX.ico") Then WScript.Quit 1
If Not fs.FolderExists(dest) Then WScript.Quit 1
tempLink = fs.BuildPath(dest, "VOLMAX-Payments-" & fs.GetTempName & ".lnk")
finalLink = fs.BuildPath(dest, name & ".lnk")
Set link = sh.CreateShortcut(tempLink)
link.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
link.Arguments = Chr(34) & root & "\Payments.vbs" & Chr(34)
link.WorkingDirectory = root
link.IconLocation = root & "\VOLMAX.ico,0"
link.Description = name
link.Save
If Not fs.FileExists(tempLink) Then WScript.Quit 1
If fs.FileExists(finalLink) Then fs.DeleteFile finalLink, True
fs.MoveFile tempLink, finalLink
If Not fs.FileExists(finalLink) Then WScript.Quit 1
If Not silent Then MsgBox name & " - OK", vbInformation, name
