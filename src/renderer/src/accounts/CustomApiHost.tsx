import * as m from "@shared/i18n/messages.generated";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../design";
import { useModalKeys } from "../design/core/modalKeys";

type Dialog = { children: ReactNode; label?: () => string; onClose: () => void };
type Entry = Dialog & { id: string };
type Registry = {
  mount: (entry: Entry) => () => void;
  update: (entry: Entry) => void;
};
const Register = createContext<Registry | null>(null);
export const CheckDialog = createContext<{
  hide: () => void;
  show: () => void;
  hidden: boolean;
  setSaveActive: (value: boolean) => void;
  finish: (saved: boolean) => void;
} | null>(null);

/** Settings and its tabs can unmount. Keep the very same form, including its
 * draft and per-line results, in the window until Save or Cancel ends it. */
export function CustomApiHost({ children }: { children: ReactNode }) {
  const [entry, setEntry] = useState<Entry>();
  const [hidden, setHidden] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveActive, setSaveActive] = useState(false);
  const entryRef = useRef<Entry | undefined>(undefined);
  entryRef.current = entry;
  const retained = useRef<string | undefined>(undefined);
  const background = useRef(false);
  const show = () => {
    background.current = false;
    setHidden(false);
  };
  const [registry] = useState<Registry>(() => ({
    mount: (next) => {
      if (retained.current && retained.current !== next.id) {
        next.onClose();
        show();
        return () => {};
      }
      setSaved(false);
      // Keep the checked device, callbacks and form key fixed once it leaves Settings.
      if (retained.current !== next.id) setEntry(next);
      return () => {
        if (retained.current !== next.id)
          setEntry((old) => (old?.id === next.id ? undefined : old));
      };
    },
    update: (next) => {
      if (retained.current) return;
      setEntry((old) => (old?.id === next.id ? next : old));
    },
  }));
  const finish = (success: boolean) => {
    if (!entryRef.current) return;
    retained.current = undefined;
    setSaved(success && background.current);
    show();
    setSaveActive(false);
    setEntry(undefined);
  };
  const hide = () => {
    const active = entryRef.current;
    if (!active) return;
    // Release the opener too: its next click must open the retained form
    // even when the user has never navigated away from that screen.
    if (!retained.current) {
      retained.current = active.id;
      active.onClose();
    }
    background.current = true;
    setHidden(true);
  };
  return (
    <Register.Provider value={registry}>
      {children}
      {entry && (
        <CheckDialog.Provider key={entry.id} value={{ hide, show, hidden, setSaveActive, finish }}>
          <Surface
            {...entry}
            hidden={hidden}
            onClose={
              saveActive
                ? hide
                : () => {
                    finish(false);
                    entry.onClose();
                  }
            }
          />
        </CheckDialog.Provider>
      )}
      {saved && (
        <div className="fm-custom-return" role="status">
          <Button size="sm" onClick={() => setSaved(false)}>
            {m.accountsCustomApiSaved()}
          </Button>
        </div>
      )}
    </Register.Provider>
  );
}

export function CustomApiDialog(props: Dialog) {
  const registry = useContext(Register);
  const id = useId();
  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => registry?.mount({ ...latest.current, id }), [registry, id]);
  useLayoutEffect(() => {
    registry?.update({ ...props, id });
  }, [registry, id, props]);
  return registry ? null : <Surface {...props} hidden={false} />;
}

function Surface({
  children,
  label = m.accountsCustomApiDialogLabel,
  onClose,
  hidden,
}: Dialog & { hidden: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useModalKeys(root, onClose, !hidden);
  return createPortal(
    <div className={hidden ? undefined : "fm-custom-overlay"} hidden={hidden}>
      <div
        ref={root}
        className="fm-custom-dialog"
        role="dialog"
        aria-modal={hidden ? undefined : true}
        aria-label={label()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** When the form is hidden, its progress stays outside the hidden subtree. */
export function CheckControls({
  progress,
  backgroundAction,
}: {
  progress: string;
  backgroundAction?: string;
}) {
  const dialog = useContext(CheckDialog);
  if (!dialog) return null;
  if (dialog.hidden)
    return createPortal(
      <div className="fm-custom-return" aria-live="polite">
        <Button size="sm" onClick={dialog.show}>
          {progress || m.accountsCustomApiNotSaved()}
        </Button>
      </div>,
      document.body,
    );
  return backgroundAction ? (
    <Button variant="ghost" size="sm" onClick={dialog.hide}>
      {backgroundAction}
    </Button>
  ) : null;
}

export function CustomApiFooter({
  footHint,
  progress,
  busy,
  committing,
  saveButton,
  savePlanText,
  onCancel,
  onSave,
}: {
  footHint: string;
  progress: string;
  busy: "" | "fetch" | "save";
  committing: boolean;
  saveButton: RefObject<HTMLButtonElement | null>;
  savePlanText: string;
  onCancel: () => void;
  onSave: () => void;
}) {
  const dialog = useContext(CheckDialog);
  const saving = busy === "save";
  return (
    <>
      <div className="fm-custom-foot" data-checking={dialog && saving ? true : undefined}>
        <span className="fm-custom-hint" aria-live="polite">
          {footHint}
        </span>
        <CheckControls
          progress={progress}
          backgroundAction={
            saving
              ? committing
                ? m.accountsCustomApiSaveInBackground()
                : m.accountsCustomApiBackground()
              : undefined
          }
        />
        <Button variant="ghost" size="sm" disabled={committing} onClick={onCancel}>
          {m.accountsCustomApiCancel()}
        </Button>
        <Button
          ref={saveButton}
          variant="primary"
          size="sm"
          pending={saving}
          pendingLabel={
            committing ? m.accountsCustomApiSaving() : m.accountsCustomApiCheckingPending()
          }
          disabled={busy !== ""}
          onClick={onSave}
        >
          {m.accountsCustomApiSave()}
        </Button>
      </div>
      {savePlanText && !saving && (
        <p className="fm-custom-hint fm-custom-save-plan" data-custom-save-plan>
          {savePlanText}
        </p>
      )}
    </>
  );
}
