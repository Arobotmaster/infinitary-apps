import { currentLanguage, onLanguageChange } from "@shared/i18n/current";
import { useSyncExternalStore } from "react";
import { CustomApiHost } from "../accounts/CustomApiHost";
import { App } from "./App";

/**
 * The window, drawn in the language the page speaks (docs/i18n.md, "The
 * language choice"). A word is worded when it is drawn, so a change of
 * language remounts the shell and its frames. CustomApiHost stays outside
 * the keyed shell so a retained draft keeps its form and in-flight request.
 */
export function LanguageRoot() {
  const language = useSyncExternalStore(onLanguageChange, currentLanguage);
  return (
    <CustomApiHost>
      <App key={language} />
    </CustomApiHost>
  );
}
