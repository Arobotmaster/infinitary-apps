import type { HostBrowserOpen } from "@core/host";

export function strictChromeOptions(input: HostBrowserOpen, profileDir: string) {
  return {
    profileDir,
    fontconfig: input.fontconfig,
    ...(input.installedOnly ? { kept: true as const } : {}),
  };
}
