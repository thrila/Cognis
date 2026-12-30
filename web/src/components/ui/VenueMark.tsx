import type { ReactNode } from "react";
import { Flame } from "lucide-react";

// The venues' own marks, from their own sites (garuda.markets/logo.svg, pump.fun/logo.png). Phoenix has a plain sign.
const GARUDA = "M671,1191C632,1122 574,1047 517,992C506,980 479,957 476,955C476,954 471,936 457,884C452,867 445,841 441,826C436,811 428,781 423,760C417,740 412,722 411,720C411,719 418,725 426,734C469,775 511,803 595,847C640,870 657,884 668,906C677,923 676,914 676,1066C676,1140 676,1200 676,1200C676,1200 673,1196 671,1191ZM732,1064L732,926L736,918C740,906 747,895 757,885C771,870 779,865 822,843C896,805 943,773 983,733C991,726 997,720 997,720C996,721 992,739 986,759C980,780 975,800 973,805C972,810 968,826 963,842C959,857 952,884 947,901C942,918 937,937 935,943L933,954L917,968C854,1024 793,1099 746,1177C740,1188 734,1198 733,1199C732,1200 732,1152 732,1064ZM692,830C661,810 605,781 550,758C526,747 484,731 482,731C480,731 480,729 480,714L480,697L515,697C554,697 562,696 577,691C620,676 656,630 667,576C671,557 671,548 671,366L671,189L704,189L737,189L737,374L738,558L740,570C750,626 784,672 828,689C844,696 847,696 890,697L928,697L928,714L928,731L921,733C868,750 759,802 714,832C709,835 705,838 704,838C704,838 698,834 692,830ZM421,649C421,602 422,581 425,562C441,467 502,386 593,341C603,336 626,325 628,325C628,325 628,369 628,423L628,521L620,531C598,559 571,579 518,606C464,635 442,653 426,683C424,687 422,691 421,691C421,691 421,672 421,649ZM984,686C970,657 945,635 898,610C841,581 811,559 788,531L780,521L780,423L780,325L782,326C787,327 813,339 825,346C904,388 961,461 979,544C986,572 986,579 987,634C987,662 987,686 987,688L986,692L984,686Z";

export function VenueMark(props: { venue: string; size?: number }): ReactNode {
  const { venue, size = 28 } = props;
  if (venue === "pumpfun") return <img alt="" src="/venues/pumpfun.webp" width={size} height={size} className="shrink-0" />;
  if (venue === "phoenix") return <Flame aria-hidden size={size} strokeWidth={1.5} className="shrink-0" />;
  if (venue === "garuda") {
    return (
      <svg aria-hidden viewBox="407 185 593 1018" width={size} height={size} fill="currentColor" className="shrink-0">
        <path d={GARUDA} />
      </svg>
    );
  }
  // Venues not live yet get a quiet monogram until their own mark is drawn.
  const letters = venue.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
  return (
    <span aria-hidden className="venue-monogram" style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.34)) }}>
      {letters}
    </span>
  );
}
