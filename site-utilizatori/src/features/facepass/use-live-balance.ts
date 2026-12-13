import { useEffect, useState } from 'react';
import { useFacePass } from './store';
import { subscribeToBalance } from './wallet-service';

/**
 * Balance shown on every screen. For the signed-in (Firebase) participant it is read live from Firestore,
 * so a top-up made on the phone appears instantly at the kiosk and at the bar; demo participants use the store.
 */
export function useLiveBalance(participantId: string): number | undefined {
  const { participants, cloudId } = useFacePass();
  const storeBalance = participants.find(p => p.id === participantId)?.balance;
  const isCloud = cloudId !== null && participantId === cloudId;
  const [live, setLive] = useState<{ id: string; balance: number } | null>(null);

  useEffect(() => {
    if (!isCloud) return;
    return subscribeToBalance(participantId, balance => setLive({ id: participantId, balance }));
  }, [isCloud, participantId]);

  return isCloud && live?.id === participantId ? live.balance : storeBalance;
}
