import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api } from '../lib/tauri';
import { StillWorkingPopup } from './StillWorkingPopup';

export function StillWorkingOverlay() {
  const [open, setOpen] = useState(true);
  const [triggerKey, setTriggerKey] = useState(1);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    const unlistenPromise = listen('still-working:show', () => {
      setTriggerKey((k) => k + 1);
      setOpen(true);
    });

    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  const handleRespond = (keepWorking: boolean) => {
    setOpen(false);
    void api.respondStillWorking(keepWorking);
  };

  return (
    <StillWorkingPopup
      standalone
      open={open}
      triggerKey={triggerKey}
      onConfirmYes={() => handleRespond(true)}
      onConfirmNo={() => handleRespond(false)}
    />
  );
}
