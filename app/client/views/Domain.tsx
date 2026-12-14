import { FormEvent, useCallback, useEffect, useState, type ReactNode } from "react";
import type { CustomDomain, DnsRecord, DomainInfo } from "../../shared/types";
import { api, errorMessage } from "../api";

/** How often the page checks on progress while it waits for DNS, ACM or CloudFront. */
const POLL_MS = 10_000;

type Message = { text: string; error?: boolean } | null;

/** Still waiting on something that will change without anyone doing anything here. */
const waiting = (d: CustomDomain) => d.certificate !== "failed" && !(d.connected && d.deployed);

export function Domain() {
  const [info, setInfo] = useState<DomainInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const refresh = useCallback(async (quiet = false) => {
    setChecking(true);
    try {
      setInfo(await api.getDomain());
      if (!quiet) setMessage(null);
    } catch (err) {
      setMessage({ text: errorMessage(err, "Could not load the domain"), error: true });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Keeps checking while the page is open and something is still on its way, which is also
  // what connects the domain to CloudFront the moment its certificate is issued.
  const domain = info?.domain;
  const keepChecking = Boolean(domain && waiting(domain));
  useEffect(() => {
    if (!keepChecking) return;
    const timer = setInterval(() => { if (!document.hidden) refresh(true); }, POLL_MS);
    return () => clearInterval(timer);
  }, [keepChecking, refresh]);

  async function run(action: () => Promise<DomainInfo>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      setInfo(await action());
      setMessage({ text: done });
    } catch (err) {
      setMessage({ text: errorMessage(err, "That didn't work"), error: true });
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (!domain) return;
    const live = domain.connected ? " Visitors using it will no longer reach the website." : "";
    if (!confirm(`Remove ${domain.names.join(" and ")} from this website?${live}`)) return;
    run(api.removeDomain, `Removed ${domain.names.join(" and ")}. The website is still at https://${info!.cloudFrontDomain}/.`);
  }

  return (
    <>
      <h1>Domain</h1>
      <p className="muted narrow">
        Give the website your own address, such as www.example.com, instead of the one it started with.
        Its admin moves too: it will be at that address followed by /admin.
      </p>
      {message && <p role={message.error ? "alert" : "status"} className={`notice ${message.error ? "error" : "success"}`}>{message.text}</p>}
      {!info ? (
        !message?.error && <p className="muted">Loading…</p>
      ) : domain ? (
        <DomainProgress
          domain={domain}
          busy={busy}
          checking={checking}
          onCheck={() => refresh()}
          onRemove={remove}
        />
      ) : info.deploymentDomains.length ? (
        <p className="notice narrow">
          This website's domain, <strong>{info.deploymentDomains.join(", ")}</strong>, is set in its deployment
          settings. To manage it here instead, remove it from the instance's settings file and deploy again.
        </p>
      ) : (
        <AddDomain
          current={info.cloudFrontDomain}
          busy={busy}
          onAdd={(name, www) => run(() => api.addDomain(name, www), "Domain added. Now add the DNS records below.")}
        />
      )}
    </>
  );
}

function AddDomain({ current, busy, onAdd }: { current: string; busy: boolean; onAdd: (name: string, www: boolean) => void }) {
  const [name, setName] = useState("");
  const [www, setWww] = useState(false);
  const host = name.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  const offerWww = host.includes(".") && !host.startsWith("www.");

  function submit(e: FormEvent) {
    e.preventDefault();
    onAdd(name, offerWww && www);
  }

  return (
    <form className="panel stack narrow" onSubmit={submit}>
      <p className="muted" style={{ margin: 0 }}>
        The website is currently at <a href={`https://${current}/`} target="_blank" rel="noreferrer">{current}</a>.
      </p>
      <label>
        Domain name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="www.example.com" maxLength={253} required autoFocus spellCheck={false} />
        <small className="muted">A domain you own. You'll need to add a few records where its DNS is managed, usually where you bought it.</small>
      </label>
      {offerWww && (
        <label className="checkline">
          <input type="checkbox" checked={www} onChange={(e) => setWww(e.target.checked)} />
          Also use www.{host}
        </label>
      )}
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? "Adding…" : "Add domain"}</button>
      </div>
    </form>
  );
}

type StepState = "done" | "waiting" | "todo" | "failed" | "later";
const STEP_LABELS: Record<StepState, string> = { done: "Done", waiting: "In progress", todo: "Over to you", failed: "Needs attention", later: "Not yet" };

function Step({ n, title, state, children }: { n: number; title: string; state: StepState; children: ReactNode }) {
  return (
    <section className="panel stack domainstep">
      <h2>
        <span className="stepnumber">{n}</span> {title}
        <span className={`badge ${state}`}>{STEP_LABELS[state]}</span>
      </h2>
      {children}
    </section>
  );
}

function DomainProgress({ domain, busy, checking, onCheck, onRemove }: {
  domain: CustomDomain;
  busy: boolean;
  checking: boolean;
  onCheck: () => void;
  onRemove: () => void;
}) {
  const { certificate, connected, deployed } = domain;
  const main = domain.names[0];
  const ownership: StepState = certificate === "issued" ? "done" : certificate === "failed" ? "failed" : certificate === "pending" ? "todo" : "waiting";
  const connection: StepState = certificate !== "issued" ? "later" : domain.problem ? "failed" : connected && deployed ? "done" : "waiting";

  return (
    <div className="stack domain">
      <div className="heading-row">
        <h2>{domain.names.join(" and ")}</h2>
        <span className="spacer" />
        <button onClick={onCheck} disabled={busy || checking}>{checking ? "Checking…" : "Check now"}</button>
        <button className="danger" onClick={onRemove} disabled={busy}>Remove domain</button>
      </div>

      {connected && deployed && (
        <p className="notice success">
          The website is live at <a href={`https://${main}/`} target="_blank" rel="noreferrer">https://{main}/</a> once
          the records in step 3 are in place. Its admin is at https://{main}/admin.
        </p>
      )}

      <Step n={1} title="Prove you own the domain" state={ownership}>
        {certificate === "failed" ? (
          <p className="notice error">{domain.failureReason}</p>
        ) : certificate === "requested" ? (
          <p className="muted">Amazon is preparing the records to add. This takes a few seconds…</p>
        ) : (
          <>
            <p className="muted">
              {certificate === "issued"
                ? "Amazon found these records and issued a security certificate (for https) for your domain. "
                : "Add these records where your domain's DNS is managed. Amazon checks for them every few minutes and then issues a security certificate (for https). "}
              <strong>Leave them in place:</strong> they're also used to renew the certificate automatically.
            </p>
            <Records records={domain.validationRecords} showVerified={certificate !== "issued"} />
          </>
        )}
      </Step>

      <Step n={2} title="Connect the domain to the website" state={connection}>
        {domain.problem ? (
          <p className="notice error">{domain.problem}</p>
        ) : connection === "later" ? (
          <p className="muted">This happens by itself as soon as step 1 is done.</p>
        ) : !deployed ? (
          <p className="muted">Connected. Amazon's network is rolling the change out worldwide, which usually takes 5 to 15 minutes.</p>
        ) : (
          <p className="muted">The website now answers to {domain.names.join(" and ")}.</p>
        )}
      </Step>

      <Step n={3} title="Send visitors to the website" state={connected ? "todo" : "later"}>
        <p className="muted">
          Add {domain.trafficRecords.length > 1 ? "these records" : "this record"} so the domain leads to the website.
          {!connected && " You can add it now; it starts working after step 2."}
          {" "}If one of these is your root domain (like example.com rather than www.example.com), your DNS
          provider may not allow a CNAME there: use an ALIAS or ANAME record with the same value instead.
          Replace any existing A, AAAA or CNAME records for the same name.
        </p>
        <Records records={domain.trafficRecords} />
      </Step>
    </div>
  );
}

function Records({ records, showVerified }: { records: DnsRecord[]; showVerified?: boolean }) {
  return (
    <>
      <table className="table dnstable">
        <thead>
          <tr><th>Type</th><th>Name</th><th>Value</th>{showVerified && <th>Found</th>}</tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.name}>
              <td>{r.type}</td>
              <td><code>{r.name}</code> <Copy text={r.name} /></td>
              <td><code>{r.value}</code> <Copy text={r.value} /></td>
              {showVerified && <td>{r.verified ? "Yes" : "Not yet"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <small className="muted">
        Some DNS providers add your domain to the end of the name by themselves. If yours does, enter only the part before your domain.
      </small>
    </>
  );
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="textlink copy"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
