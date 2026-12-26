import { Link } from 'react-router-dom';
import { BoardList } from '@/components/board';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { Failure, Loading } from '@/components/ui';
import { buttonClass } from '@/components/ui/Button';
import { useBoard } from '@/hooks/queries';

/** The leaderboard without an account: results in the open, rules kept private. */
export function PublicBoardPage() {
  usePageTitle('Leaderboard');
  const res = useBoard('all');
  return (
    <div className="container-page py-12 sm:py-20">
      <h1 className="display max-w-3xl text-display">Ranked by how hard the result is to fake.</h1>
      <p className="mt-5 max-w-xl text-[17px] leading-7 text-muted">
        Every strategy here passed tests on data it had not seen. More trades and steadier results rank higher, and every extra try at the sealed data counts against it. You see the results; the rules stay with whoever wrote them.
      </p>
      <div className="mt-12">
        {res.state === 'loading' ? <Loading label="Loading the leaderboard" rows={6} /> : null}
        {res.state === 'error' ? <Failure what="The leaderboard" error={res.error} retry={res.retry} /> : null}
        {res.state === 'ready' && res.data.entries.length === 0 ? <p className="display max-w-xl border-t border-border pt-8 text-title">No one is on it yet. The first place is open.</p> : null}
        {res.state === 'ready' && res.data.entries.length > 0 ? <BoardList entries={res.data.entries} /> : null}
      </div>
      <div className="mt-10 flex flex-wrap gap-3">
        <Link to="/app/leaderboard" className={buttonClass('primary', 'lg')}>
          List or follow a strategy
        </Link>
        <Link to="/app/playbooks" className={buttonClass('secondary', 'lg')}>
          Build one
        </Link>
      </div>
      <p className="mt-10 max-w-2xl text-[13px] leading-5 text-muted">All results are simulated. A good past says nothing certain about what comes next. Listed strategies run on paper only.</p>
    </div>
  );
}
