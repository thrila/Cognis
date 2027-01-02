import type { AssetService } from "./assets.js";
import type { AuthService } from "./auth.js";
import type { CatalogService } from "./catalog.js";
import type { ExecutionService } from "./execution.js";
import type { HuntService } from "./hunts.js";
import type { ListingService } from "./listings.js";
import type { MarketService } from "./market.js";
import type { NotifyService } from "./notify.js";
import type { OAuthService } from "./oauth.js";
import type { PoolSignalService } from "./pool-signals.js";
import type { PeopleService } from "./people.js";
import type { PortfolioService } from "./portfolio.js";
import type { ProfileService } from "./profile.js";
import type { PromoService } from "./promos.js";
import type { RunService } from "./runs.js";
import type { EvidenceService } from "./evidence.js";
import type { HistoryService } from "./history.js";
import type { ScenarioService } from "./scenarios.js";
import type { SetupService } from "./setups.js";
import type { CopyService } from "./copies.js";
import type { HedgeService } from "./hedges.js";
import type { StreamService } from "./stream.js";
import type { StrategyLogService } from "./strategy-log.js";
import type { StudyService } from "./studies.js";
import type { AlertService } from "./alerts.js";
import type { LifecycleService } from "./lifecycle.js";
import type { AgentService } from "./agents.js";
import type { GrowthService } from "./growth.js";
import type { PushService } from "./push.js";
import type { WatchService } from "./watches.js";

/** Every service, built once by the wiring and handed to the controllers. */
export interface Services {
  auth: AuthService;
  oauth: OAuthService;
  catalog: CatalogService;
  market: MarketService;
  runs: RunService;
  studies: StudyService;
  notify: NotifyService;
  watches: WatchService;
  alerts: AlertService;
  push: PushService;
  agents: AgentService;
  growth: GrowthService;
  lifecycle: LifecycleService;
  execution: ExecutionService;
  listings: ListingService;
  hunts: HuntService;
  assets: AssetService;
  scenarios: ScenarioService;
  evidence: EvidenceService;
  history: HistoryService;
  logs: StrategyLogService;
  stream: StreamService;
  copies: CopyService;
  hedges: HedgeService;
  setups: SetupService;
  poolSignals: PoolSignalService;
  promos: PromoService;
  profile: ProfileService;
  portfolio: PortfolioService;
  people: PeopleService;
  /** The page agent chats draw tool results with, or null when it was not built. */
  card: () => Promise<string | null>;
  /** Where this server's own pages live, for links out of a chat. */
  home: string;
}
