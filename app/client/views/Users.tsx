import { FormEvent, useEffect, useState } from "react";
import type { UserRole, UserSummary } from "../../shared/types";
import { api, errorMessage, type UserChange } from "../api";

const MIN_PASSWORD_LENGTH = 12; // same rule as server/users.ts
const ROLE_LABELS: Record<UserRole, string> = { admin: "Administrator", editor: "Editor" };

/** A random password to hand to the new user; they can't change it themselves yet. */
function generatePassword() {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint32Array(16)), (n) => chars[n % chars.length]).join("");
}

export function Users({ me }: { me: string }) {
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    api.listUsers().then(setUsers, (err) => setMessage({ text: errorMessage(err, "Could not load users"), error: true }));
  }, []);

  /** Runs a change, then replaces the user's row with what the server returned. */
  async function run(action: () => Promise<UserSummary | null>, done: string, email: string) {
    setBusy(true);
    setMessage(null);
    try {
      const updated = await action();
      setUsers((list) => (list ?? []).flatMap((u) => (u.email !== email ? [u] : updated ? [updated] : [])));
      setMessage({ text: done });
      return true;
    } catch (err) {
      setMessage({ text: errorMessage(err, "That didn't work"), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const change = (u: UserSummary, c: UserChange, done: string) => run(() => api.updateUser(u.email, c), done, u.email);

  function remove(u: UserSummary) {
    if (!confirm(`Delete the login for ${u.email}? They will be signed out straight away.`)) return;
    run(async () => { await api.deleteUser(u.email); return null; }, `Deleted ${u.email}.`, u.email);
  }

  return (
    <>
      <div className="heading-row">
        <h1>Users</h1>
        {!adding && <button className="primary" onClick={() => { setAdding(true); setMessage(null); }}>Add user</button>}
      </div>
      <p className="muted narrow">
        Everyone listed here can sign in and edit this website. Administrators can also manage users.
      </p>
      {adding && (
        <AddUser
          onCancel={() => setAdding(false)}
          onAdded={(u) => {
            setUsers((list) => [...(list ?? []), u].sort((a, b) => a.email.localeCompare(b.email)));
            setAdding(false);
            setMessage({ text: `Added ${u.email}. Send them the password you chose; they sign in at ${location.origin}/admin.` });
          }}
        />
      )}
      {message && <p role={message.error ? "alert" : "status"} className={`notice ${message.error ? "error" : "success"}`}>{message.text}</p>}
      {users === null ? (
        !message?.error && <p className="muted">Loading…</p>
      ) : (
        <table className="table">
          <thead>
            <tr><th>Email</th><th>Role</th><th>Added</th></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const self = u.email === me;
              const other: UserRole = u.role === "admin" ? "editor" : "admin";
              return (
                <tr key={u.email}>
                  <td>
                    <strong>{u.email}</strong>
                    {self && <span className="badge">You</span>}
                    {u.disabled && <span className="badge">Disabled</span>}
                    {self ? (
                      <div className="rowactions muted">Another administrator can change your account.</div>
                    ) : (
                      <div className="rowactions">
                        <button className="textlink" disabled={busy} onClick={() => change(u, { role: other }, `${u.email} is now ${ROLE_LABELS[other].toLowerCase()}.`)}>
                          Make {ROLE_LABELS[other].toLowerCase()}
                        </button>
                        <button className="textlink" disabled={busy} onClick={() => setResetting(resetting === u.email ? null : u.email)}>
                          Reset password
                        </button>
                        <button className="textlink" disabled={busy} onClick={() => change(u, { signOut: true }, `Signed ${u.email} out everywhere.`)}>
                          Sign out everywhere
                        </button>
                        <button className="textlink" disabled={busy} onClick={() => change(u, { disabled: !u.disabled }, u.disabled ? `${u.email} can sign in again.` : `${u.email} is disabled and has been signed out.`)}>
                          {u.disabled ? "Enable" : "Disable"}
                        </button>
                        <button className="textlink danger" disabled={busy} onClick={() => remove(u)}>Delete</button>
                      </div>
                    )}
                    {resetting === u.email && (
                      <ResetPassword
                        busy={busy}
                        onCancel={() => setResetting(null)}
                        onSubmit={async (password) => {
                          if (await change(u, { password }, `Changed the password for ${u.email} and signed them out everywhere.`)) setResetting(null);
                        }}
                      />
                    )}
                  </td>
                  <td>{ROLE_LABELS[u.role]}</td>
                  <td className="muted">{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Password
      <span className="row">
        {/* Shown as text so it can be copied and sent to the user. */}
        <input type="text" autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value)}
          minLength={MIN_PASSWORD_LENGTH} maxLength={1024} required style={{ flex: 1 }} />
        <button type="button" onClick={() => onChange(generatePassword())}>Generate</button>
      </span>
      <small className="muted">At least {MIN_PASSWORD_LENGTH} characters.</small>
    </label>
  );
}

function AddUser({ onAdded, onCancel }: { onAdded: (u: UserSummary) => void; onCancel: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(generatePassword);
  const [role, setRole] = useState<UserRole>("editor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onAdded(await api.createUser(email, password, role));
    } catch (err) {
      setError(errorMessage(err, "Could not add the user"));
      setBusy(false);
    }
  }

  return (
    <form className="panel stack narrow" onSubmit={submit} style={{ marginBottom: 16 }}>
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required autoFocus /></label>
      <PasswordField value={password} onChange={setPassword} />
      <label>
        Role
        <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
          <option value="editor">Editor: edits pages, media, design and settings</option>
          <option value="admin">Administrator: also manages users</option>
        </select>
      </label>
      {error && <p role="alert" className="notice error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? "Adding…" : "Add user"}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function ResetPassword({ busy, onSubmit, onCancel }: { busy: boolean; onSubmit: (password: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState(generatePassword);
  return (
    <form className="stack" style={{ marginTop: 10, maxWidth: 420 }} onSubmit={(e) => { e.preventDefault(); onSubmit(password); }}>
      <PasswordField value={password} onChange={setPassword} />
      <div className="row">
        <button className="primary" disabled={busy}>Set password</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
