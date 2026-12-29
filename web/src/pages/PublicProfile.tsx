import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { usePageTitle } from "../components/layout/ScrollManager";
import { Avatar, Books } from "../components/profile.js";
import { Failure, Loading } from "../components/ui.js";
import { buttonClass } from "../components/ui/Button";
import { publicBooksOf, sinceText } from "../domain/profile.js";
import { usePerson } from "../hooks/queries.js";

/** Someone's public page (/u/<handle>). A private profile and a missing one read the same here. */
export function PublicProfilePage(): ReactNode {
  const handle = useParams()["handle"] ?? "";
  usePageTitle(`@${handle}`);
  const res = usePerson(handle);
  if (res.state === "loading") return <div className="container-page py-12"><Loading label="Loading the profile" rows={6} /></div>;
  if (res.state === "error")
    return (
      <div className="container-page py-16 sm:py-24">
        {res.error.code === "not_found" ? (
          <>
            <h1 className="display text-display">No public profile here.</h1>
            <Link to="/leaderboard" className={`${buttonClass("secondary", "lg")} mt-8`}>
              See the leaderboard
            </Link>
          </>
        ) : (
          <Failure what="This profile" error={res.error} retry={res.retry} />
        )}
      </div>
    );
  const p = res.data;
  const books = publicBooksOf(p);
  return (
    <div className="container-page grid gap-8 py-10 sm:py-16">
      <header className="who">
        <div className="who-id">
          <Avatar src={p.picture_at === null ? null : `/api/v1/people/${p.handle}/picture?v=${String(p.picture_at)}`} seed={p.handle} size={112} />
          <div className="min-w-0">
            <h1 className="display">{p.display_name === "" ? p.handle : p.display_name}</h1>
            <p className="mt-1 text-lead text-muted">
              @{p.handle}, since {sinceText(p.since)}
            </p>
            {p.bio === "" ? null : <p className="mt-2 max-w-lg text-lead">{p.bio}</p>}
          </div>
        </div>
        <Link to="/app/playbooks" className={buttonClass("primary", "lg")}>
          Test your own strategy
        </Link>
      </header>
      {books.length === 0 ? <p className="display border-t border-border pt-8 text-title">No paper runs yet.</p> : <Books books={books} />}
      <p className="text-note text-muted">{p.note}</p>
    </div>
  );
}
