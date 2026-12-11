import type { AuthService } from "./auth.js";
import type { CatalogService } from "./catalog.js";
import type { MarketService } from "./market.js";
import type { NotifyService } from "./notify.js";
import type { RunService } from "./runs.js";
import type { StudyService } from "./studies.js";
import type { WatchService } from "./watches.js";

/** Every service, built once by the wiring and handed to the controllers. */
export interface Services {
  auth: AuthService;
  catalog: CatalogService;
  market: MarketService;
  runs: RunService;
  studies: StudyService;
  notify: NotifyService;
  watches: WatchService;
}
