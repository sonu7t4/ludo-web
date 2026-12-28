import { useEffect, useState } from 'react';

/** Milliseconds remaining until `deadline` (server timestamp), correcting for client/server clock offset. */
export function useCountdown(deadline: number | null, serverOffsetMs = 0): number {
  const [remaining, setRemaining] = useState(() =>
    deadline === null ? 0 : Math.max(0, deadline - (Date.now() + serverOffsetMs)),
  );

  useEffect(() => {
    if (deadline === null) {
      setRemaining(0);
      return;
    }
    const update = () => setRemaining(Math.max(0, deadline - (Date.now() + serverOffsetMs)));
    update();
    const id = window.setInterval(update, 200);
    return () => window.clearInterval(id);
  }, [deadline, serverOffsetMs]);

  return remaining;
}
