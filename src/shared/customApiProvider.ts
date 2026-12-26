export const CUSTOM_API_PROVIDER_PREFIX = "fm-custom-";
export const customApiProviderPattern = /^fm-custom-[a-f0-9]{16}$/;
export function isCustomApiProvider(provider: string): boolean {
  return customApiProviderPattern.test(provider);
}
