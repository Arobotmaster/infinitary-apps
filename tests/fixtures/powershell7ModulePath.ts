/**
 * The module path PowerShell 7 hands every program it starts, as a program started from PowerShell 7
 * on a GitHub-hosted Windows Server 2025 runner read it: PowerShell 7's own module folders come
 * first, ahead of Windows PowerShell's, and the runner image adds its own after them.
 */
export const POWERSHELL_7_MODULE_PATH =
  "C:\\Users\\runneradmin\\Documents\\PowerShell\\Modules;C:\\Program Files\\PowerShell\\Modules;c:\\program files\\powershell\\7\\Modules;C:\\\\Modules\\az_15.6.1;C:\\Users\\packer\\Documents\\WindowsPowerShell\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules;C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules;C:\\Program Files\\Microsoft SQL Server\\130\\Tools\\PowerShell\\Modules\\";
