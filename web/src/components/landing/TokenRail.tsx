import TokenJUP from '@web3icons/react/icons/tokens/TokenJUP';
import TokenMNDE from '@web3icons/react/icons/tokens/TokenMNDE';
import TokenPYTH from '@web3icons/react/icons/tokens/TokenPYTH';
import TokenRAY from '@web3icons/react/icons/tokens/TokenRAY';
import TokenSOL from '@web3icons/react/icons/tokens/TokenSOL';
import TokenUSDC from '@web3icons/react/icons/tokens/TokenUSDC';
import NetworkSolana from '@web3icons/react/icons/networks/NetworkSolana';
import WalletBackpack from '@web3icons/react/icons/wallets/WalletBackpack';
import WalletPhantom from '@web3icons/react/icons/wallets/WalletPhantom';
import WalletSolflare from '@web3icons/react/icons/wallets/WalletSolflare';
import type { ReactNode } from 'react';

interface RailItem {
  readonly label: string;
  readonly icon: ReactNode;
}

const ITEMS: readonly RailItem[] = [
  { label: 'SOL', icon: <TokenSOL size={22} aria-hidden="true" /> },
  { label: 'USDC', icon: <TokenUSDC size={22} aria-hidden="true" /> },
  { label: 'JUP', icon: <TokenJUP size={22} aria-hidden="true" /> },
  { label: 'RAY', icon: <TokenRAY size={22} aria-hidden="true" /> },
  { label: 'PYTH', icon: <TokenPYTH size={22} aria-hidden="true" /> },
  { label: 'MNDE', icon: <TokenMNDE size={22} aria-hidden="true" /> },
  { label: 'Solana', icon: <NetworkSolana size={22} aria-hidden="true" /> },
  { label: 'Phantom', icon: <WalletPhantom size={22} aria-hidden="true" /> },
  { label: 'Backpack', icon: <WalletBackpack size={22} aria-hidden="true" /> },
  { label: 'Solflare', icon: <WalletSolflare size={22} aria-hidden="true" /> },
];

function Group({ hidden = false }: { readonly hidden?: boolean }) {
  return (
    <ul className="flex shrink-0 items-center gap-2.5 pr-2.5" aria-hidden={hidden ? true : undefined}>
      {ITEMS.map((item) => (
        <li
          key={item.label}
          className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-muted"
        >
          <span className="grid h-5 w-5 place-items-center" aria-hidden="true">
            {item.icon}
          </span>
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function TokenRail() {
  return (
    <section className="border-y border-border bg-bg py-6" aria-labelledby="rail-title">
      <div className="container-page">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-8">
          <p id="rail-title" className="shrink-0 text-caption uppercase tracking-[0.12em] text-muted">
            Works with the long tail
          </p>
          <div className="marquee marquee-mask min-w-0 flex-1 overflow-hidden">
            <div className="marquee-track">
              <Group />
              <Group hidden />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
