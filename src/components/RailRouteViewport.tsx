import { useEffect, useRef } from 'react';
import { RailRouteEngine } from '../game/RailRouteEngine';
import type { HudSnapshot } from '../game/types';

interface RailRouteViewportProps {
  engineRef: React.MutableRefObject<RailRouteEngine | null>;
  onHudSync: (snapshot: HudSnapshot) => void;
  onAlert: (message: string, variant: 'info' | 'success' | 'danger') => void;
  onUpgradeChange: (upgrades: { autoSignal: boolean; autoSwitch: boolean }) => void;
  onContextLostChange: (lost: boolean) => void;
}

export function RailRouteViewport({
  engineRef,
  onHudSync,
  onAlert,
  onUpgradeChange,
  onContextLostChange,
}: RailRouteViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelsRef = useRef<HTMLDivElement | null>(null);

  const callbacksRef = useRef({
    onHudSync,
    onAlert,
    onUpgradeChange,
    onContextLostChange,
  });
  callbacksRef.current = {
    onHudSync,
    onAlert,
    onUpgradeChange,
    onContextLostChange,
  };

  useEffect(() => {
    const mountEl = mountRef.current;
    const labelsEl = labelsRef.current;
    if (!mountEl || !labelsEl) return;

    const engine = new RailRouteEngine(mountEl, labelsEl, {
      onHudSync: (s) => callbacksRef.current.onHudSync(s),
      onAlert: (msg, v) => callbacksRef.current.onAlert(msg, v),
      onUpgradeChange: (u) => callbacksRef.current.onUpgradeChange(u),
      onContextLostChange: (lost) => callbacksRef.current.onContextLostChange(lost),
    });

    engineRef.current = engine;

    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, [engineRef]);

  return (
    <>
      <div
        ref={mountRef}
        className="fixed inset-0 z-[1] w-full h-full"
        aria-label="歐洲中央車站 3D 鐵路調度場景"
      />
      <div
        ref={labelsRef}
        className="fixed inset-0 z-[2] pointer-events-none overflow-hidden"
        aria-hidden="true"
      />
    </>
  );
}
