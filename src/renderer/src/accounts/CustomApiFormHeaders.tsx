import { CUSTOM_API_MAX_HEADERS, type CustomApiView } from "@shared/customApi";
import type { CustomFileDefinition, CustomHomeConnection } from "@shared/customApiFile";
import * as m from "@shared/i18n/messages.generated";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../design";
import { focusWithRing } from "../design/focus";
import { FormInput } from "./FormInput";

/** `saved`: a secret value the owner already holds; left empty, it is kept at the same address. */
const emptyHeader = () => ({
  name: "",
  value: "",
  secret: true,
  saved: false,
  uiId: crypto.randomUUID(),
});
type FormHeader = ReturnType<typeof emptyHeader>;

export function useCustomApiHeaders(
  id: string,
  defined: CustomFileDefinition | CustomHomeConnection | undefined,
  original: CustomApiView | undefined,
) {
  const [headers, setHeaders] = useState<FormHeader[]>(
    (defined?.headers ?? original?.headers)?.map((header) => ({
      ...emptyHeader(),
      name: header.name,
      value: header.value ?? "",
      secret: header.secret,
      // A secret this computer already keeps for the same header stays kept.
      saved:
        header.secret &&
        (!defined ||
          Boolean(
            original?.headers.some(
              (kept) => kept.secret && kept.name.toLowerCase() === header.name.toLowerCase(),
            ),
          )),
    })) ?? [],
  );
  const [headersOpen, setHeadersOpen] = useState(Boolean((defined ?? original)?.headers.length));
  // After Add or Remove, the keyboard lands on that row's name, a neighbor's, or the section.
  const focusHeaderRow = useRef<number | undefined>(undefined);
  const headersSummary = useRef<HTMLElement>(null);
  useEffect(() => {
    const at = focusHeaderRow.current;
    if (at === undefined) return;
    focusHeaderRow.current = undefined;
    const row = Math.min(at, headers.length - 1);
    const target =
      (row >= 0 ? document.getElementById(`${id}-header-name-${row}`) : null) ??
      headersSummary.current;
    if (target) focusWithRing(target);
  }, [headers, id]);
  return { headers, setHeaders, headersOpen, setHeadersOpen, focusHeaderRow, headersSummary };
}

export function CustomApiFormHeaders({
  id,
  state,
  locked,
  sameAddress,
  onEdited,
  error,
}: {
  id: string;
  state: ReturnType<typeof useCustomApiHeaders>;
  locked: boolean;
  sameAddress: boolean;
  onEdited: () => void;
  error: ReactNode;
}) {
  const { headers, setHeaders, headersOpen, setHeadersOpen, focusHeaderRow, headersSummary } =
    state;
  const changeHeader = (uiId: string, change: Partial<FormHeader>) => {
    onEdited();
    setHeaders((current) =>
      current.map((header) => (header.uiId === uiId ? { ...header, ...change } : header)),
    );
  };
  return (
    <details
      className="fm-custom-headers"
      open={headersOpen}
      onToggle={(event) => setHeadersOpen(event.currentTarget.open)}
    >
      <summary ref={headersSummary}>{m.accountsCustomApiHeadersTitle()}</summary>
      <p className="fm-custom-hint">{m.accountsCustomApiHeadersHint()}</p>
      {headers.map((header, index) => (
        <div className="fm-custom-header" key={header.uiId} data-custom-header={index}>
          <div className="fm-custom-field">
            <label htmlFor={`${id}-header-name-${index}`}>{m.accountsCustomApiHeaderName()}</label>
            <FormInput
              id={`${id}-header-name-${index}`}
              mono
              autoComplete="off"
              spellCheck={false}
              value={header.name}
              readOnly={locked}
              // i18n-exempt: a sample header name
              placeholder="X-Example-Header"
              onChange={(event) =>
                changeHeader(header.uiId, { name: event.target.value, saved: false })
              }
            />
          </div>
          <div className="fm-custom-field">
            <label htmlFor={`${id}-header-value-${index}`}>
              {m.accountsCustomApiHeaderValue()}
            </label>
            <FormInput
              id={`${id}-header-value-${index}`}
              mono
              type={header.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={header.value}
              readOnly={locked && !header.secret}
              placeholder={
                header.saved && sameAddress
                  ? m.accountsCustomApiSavedValueKept()
                  : m.accountsCustomApiEnterValue()
              }
              onChange={(event) =>
                changeHeader(header.uiId, { value: event.target.value, saved: false })
              }
            />
          </div>
          <div className="fm-custom-header-actions">
            <label className="fm-custom-choice">
              <input
                type="checkbox"
                checked={header.secret}
                disabled={locked}
                onChange={(event) =>
                  // A saved secret is never shown, so a visible value is typed afresh.
                  changeHeader(header.uiId, {
                    secret: event.target.checked,
                    ...(header.saved ? { value: "", saved: false } : {}),
                  })
                }
              />
              {m.accountsCustomApiSecret()}
            </label>
            {!locked && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onEdited();
                  focusHeaderRow.current = index;
                  setHeaders(headers.filter((entry) => entry.uiId !== header.uiId));
                }}
              >
                {m.accountsCustomApiRemoveHeader()}
              </Button>
            )}
          </div>
        </div>
      ))}
      {!locked && headers.length < CUSTOM_API_MAX_HEADERS && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onEdited();
            focusHeaderRow.current = headers.length;
            setHeaders([...headers, emptyHeader()]);
          }}
        >
          {m.accountsCustomApiAddHeader()}
        </Button>
      )}
      {error}
    </details>
  );
}
