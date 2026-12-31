import { useCallback, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Check, ExternalLink, Play, Plus, X } from "lucide-react";
import { renderSVG } from "uqr";
import type { Access, Mine } from "../api/schemas.js";
import { BoardList, type Entry } from "../components/board.js";
import { PageHead } from "../components/controls.js";
import { Button, Failure, IconButton, Loading } from "../components/ui.js";
import { useAccess, useAnswer, useFollow, useList, useWithdraw, type Action } from "../hooks/actions.js";
import { newStrategy } from "../domain/venue.js";
import { useBoard, useMine, usePlaybooks } from "../hooks/queries.js";
import { passed } from "../domain/steps.js";

// The leaderboard for someone signed in: ask for a strategy or pay its author, follow it on
// paper, list one of your own, and let people in.

function Problem(props: { of: Pick<Action<never[]>, "error"> }): ReactNode {
  const { error } = props.of;
  return error === null ? null : (
    <p role="alert" className="mt-2 text-note text-loss">
      {error.message}
      {error.fix === undefined ? "" : ` ${error.fix}`}
    </p>
  );
}

export function LeaderboardPage(): ReactNode {
  const board = useBoard("all");
  const mine = useMine("all");
  const refreshBoard = board.state === "ready" ? board.refresh : null;
  const refreshMine = mine.state === "ready" ? mine.refresh : null;
  const refresh = useCallback(() => {
    refreshBoard?.();
    refreshMine?.();
  }, [refreshBoard, refreshMine]);
  const [open, setOpen] = useState<Entry | null>(null);
  const me = mine.state === "ready" ? mine.data : null;
  return (
    <div className="screen">
      <PageHead title="Leaderboard">Validated strategies, ranked by how hard their results are to explain by luck.</PageHead>
      {board.state === "loading" ? <Loading label="Loading the leaderboard" rows={5} /> : null}
      {board.state === "error" ? <Failure what="The leaderboard" error={board.error} retry={board.retry} /> : null}
      {board.state === "ready" && board.data.entries.length === 0 ? <Nobody /> : null}
      {board.state === "ready" && board.data.entries.length > 0 ? <BoardList entries={board.data.entries} action={(e) => <RowAction entry={e} me={me} open={() => setOpen(e)} />} /> : null}
      {open === null ? null : <Ask key={open.id} entry={open} close={() => setOpen(null)} refresh={refresh} />}
      {me === null ? null : <Yours me={me} refresh={refresh} />}
    </div>
  );
}

/** An empty board, with the one step that leads onto it. */
function Nobody(): ReactNode {
  const mine = usePlaybooks("all");
  const has = mine.state === "ready" && mine.data.length > 0;
  return (
    <div className="grid justify-items-start gap-4 border-y border-border py-8">
      <p className="text-large">No one is on it yet. The first place is open to any validated strategy.</p>
      {mine.state === "loading" ? null : (
        <Button kind="primary" icon={has ? ArrowRight : Plus} href={has ? "/app/playbooks" : newStrategy("garuda")}>
          {has ? "Validate one of yours" : "New strategy"}
        </Button>
      )}
    </div>
  );
}

function RowAction(props: { entry: Entry; me: Mine | null; open: () => void }): ReactNode {
  const { entry, me } = props;
  const follow = useFollow();
  if (me === null) return null;
  const own = me.listed.some((l) => l.id === entry.id);
  const status = me.access.find((a) => a.listing === entry.id)?.status;
  if (own || status === "granted")
    return (
      <>
        <Button kind={own ? "secondary" : "primary"} icon={Play} busy={follow.busy} onClick={() => void follow.run(entry.id)}>
          Run on paper
        </Button>
        <Problem of={follow} />
      </>
    );
  if (status === "asked") return <p className="text-text-2">Waiting for {entry.author}</p>;
  if (status === "refused") return <p className="text-text-2">{entry.author} said no</p>;
  if (status === "paying")
    return (
      <Button kind="secondary" onClick={props.open}>
        Finish paying
      </Button>
    );
  return (
    <Button kind="secondary" onClick={props.open}>
      {entry.price_usdc === null ? "Ask for access" : `Get it for ${entry.price_usdc} USDC`}
    </Button>
  );
}

function Ask(props: { entry: Entry; close: () => void; refresh: () => void }): ReactNode {
  const { entry } = props;
  const { ask, check, access } = useAccess(props.refresh);
  const [note, setNote] = useState("");
  const paid = entry.price_usdc !== null;
  return (
    <section aria-labelledby="ask-h" className="card max-w-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 id="ask-h" className="text-large font-semibold">
          {paid ? `Get ${entry.title}` : `Ask ${entry.author} for ${entry.title}`}
        </h2>
        <IconButton icon={X} label="Close" onClick={props.close} />
      </div>
      {access?.pay != null ? (
        <Pay pay={access.pay} author={entry.author} busy={check.busy} check={() => void check.run(entry.id)} problem={<Problem of={check} />} />
      ) : access !== null ? (
        <p role="status" className="mt-2">
          {access.status === "granted" ? "You have it. Run it on paper from its row above." : `Asked. ${entry.author} will see it the next time they are here.`}
        </p>
      ) : paid ? (
        <>
          <p className="mt-2 text-text-2">You pay {entry.author} {entry.price_usdc} USDC once, straight from your Solana wallet to theirs. Cognis takes nothing and cannot refund it. You get to run this version on paper; you do not get its rules, and nobody promises it will make money.</p>
          <div className="mt-4">
            <Button kind="primary" busy={ask.busy} onClick={() => void ask.run(entry.id, "")}>
              Show me how to pay
            </Button>
          </div>
          <Problem of={ask} />
        </>
      ) : (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask.run(entry.id, note);
          }}
        >
          <label className="block">
            <span className="mb-1 block text-note text-text-2">A note to them (optional)</span>
            <input className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="mt-3">
            <Button kind="primary" type="submit" busy={ask.busy}>
              Send request
            </Button>
          </div>
          <Problem of={ask} />
        </form>
      )}
    </section>
  );
}

function Pay(props: { pay: NonNullable<Access["pay"]>; author: string; busy: boolean; check: () => void; problem: ReactNode }): ReactNode {
  const { pay } = props;
  const qr = useMemo(() => `data:image/svg+xml,${encodeURIComponent(renderSVG(pay.link, { border: 2 }))}`, [pay.link]);
  return (
    <div className="mt-4 grid gap-6 sm:grid-cols-[200px_1fr]">
      <img src={qr} alt="Payment code for a Solana wallet" className="size-[200px] rounded-card bg-white" />
      <div>
        <p className="display text-figure leading-8">{pay.usdc} USDC</p>
        <p className="mt-1 text-text-2">
          to {props.author}, <span className="break-all font-mono text-small">{pay.pay_to}</span>
        </p>
        <p className="mt-3 text-note text-text-2">Scan it with your wallet app, or open it here. Pay with this code only: a plain transfer cannot be matched to you.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={pay.link} className="btn btn-primary btn-app">
            Open wallet <ExternalLink aria-hidden size={16} strokeWidth={1.75} />
          </a>
          <Button kind="secondary" busy={props.busy} onClick={props.check}>
            I have paid
          </Button>
        </div>
        {props.problem}
      </div>
    </div>
  );
}

function Yours(props: { me: Mine; refresh: () => void }): ReactNode {
  const { me, refresh } = props;
  const answer = useAnswer(refresh);
  const withdraw = useWithdraw(refresh);
  return (
    <>
      {me.requests.length === 0 ? null : (
        <section aria-labelledby="req-h">
          <h2 id="req-h" className="text-large font-semibold">
            Asking for yours
          </h2>
          <ul className="card mt-3 divide-y divide-border">
            {me.requests.map((q) => (
              <li key={`${q.listing} ${q.user}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <b className="font-medium">{q.title}</b> <span className="text-text-2">{q.note === "" ? "No note" : q.note}</span>
                </span>
                <span className="flex gap-2">
                  <Button kind="secondary" icon={Check} disabled={answer.busy} onClick={() => void answer.run(q.listing, q.user, true)}>
                    Let them in
                  </Button>
                  <Button kind="ghost" disabled={answer.busy} onClick={() => void answer.run(q.listing, q.user, false)}>
                    Refuse
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <Problem of={answer} />
        </section>
      )}
      {me.listed.length === 0 ? null : (
        <section aria-labelledby="own-h">
          <h2 id="own-h" className="text-large font-semibold">
            Yours on the board
          </h2>
          <ul className="card mt-3 divide-y divide-border">
            {me.listed.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="font-medium">{l.title}</span>
                <Button kind="ghost" disabled={withdraw.busy} onClick={() => void withdraw.run(l.id)}>
                  Take it down
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-note text-text-2">People who already have access keep it.</p>
          <Problem of={withdraw} />
        </section>
      )}
      <ListForm canSell={me.can_sell} refresh={refresh} />
    </>
  );
}

function ListForm(props: { canSell: boolean; refresh: () => void }): ReactNode {
  const mine = usePlaybooks("all");
  const [playbook, setPlaybook] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [about, setAbout] = useState("");
  const [price, setPrice] = useState("");
  const [payTo, setPayTo] = useState("");
  const list = useList(() => {
    setTitle("");
    setAbout("");
    props.refresh();
  });
  // Only what the server will take: a version that passed.
  const options = mine.state === "ready" ? mine.data.filter((p) => passed(p.stage)) : [];
  const chosen = playbook === "" ? (options[0] === undefined ? "" : `${options[0].id}@${String(options[0].version)}`) : playbook;
  if (options.length === 0) return null;
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void list.run({ playbook: chosen, title, author, about, ...(price === "" ? {} : { price_usdc: Number(price), pay_to: payTo.trim() }) });
  };
  return (
    <form onSubmit={submit} className="card max-w-2xl space-y-4 p-5" aria-labelledby="list-h">
      <div>
        <h2 id="list-h" className="text-large font-semibold">
          Put one of yours up
        </h2>
        <p className="mt-1 text-text-2">Everyone sees its results, its market and the name you give. Nobody sees its rules. It has to have passed validation.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-note text-text-2">Strategy</span>
          <select className="field" value={chosen} onChange={(e) => setPlaybook(e.target.value)}>
            {options.map((p) => (
              <option key={p.id} value={`${p.id}@${String(p.version)}`}>
                {p.name} v{p.version}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-note text-text-2">Your name on the board</span>
          <input className="field" required maxLength={30} value={author} onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-note text-text-2">Title</span>
          <input className="field" required maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-note text-text-2">What it does, as much as you want to say (optional)</span>
          <textarea className="field !h-20 py-2" maxLength={280} value={about} onChange={(e) => setAbout(e.target.value)} />
        </label>
        {props.canSell ? (
          <>
            <label className="block">
              <span className="mb-1 block text-note text-text-2">Price in USDC (empty: you let people in)</span>
              <input className="field num" type="number" min={1} max={10_000} step={1} value={price} onChange={(e) => setPrice(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-note text-text-2">Solana address that gets paid</span>
              <input className="field" autoComplete="off" required={price !== ""} disabled={price === ""} value={payTo} onChange={(e) => setPayTo(e.target.value)} />
            </label>
          </>
        ) : null}
      </div>
      {props.canSell && price !== "" ? <p className="text-note text-text-2">Many countries regulate selling trading strategies. Check the rules where you and your buyers live.</p> : null}
      <Button kind="primary" type="submit" busy={list.busy}>
        List it
      </Button>
      <Problem of={list} />
    </form>
  );
}
