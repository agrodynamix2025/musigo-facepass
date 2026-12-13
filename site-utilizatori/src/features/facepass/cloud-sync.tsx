// Keeps the signed-in participant in sync between the shared FacePass store and Firestore:
// profile/state document, payment + entry history, consent record and face-template placeholder.
// Renders nothing. Inactive (demo mode) when Firebase is not configured in .env.local.
import { useEffect, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import { firestoreErrorText, getFirebaseAuth, getFirebaseDb } from '@/lib/firebase';
import { useFacePass } from './store';
import { ensureParticipantDoc, participantRef, recordEntry, subscribeHistory, writeParticipantPatch } from './cloud';
import { applyPatch, docToParticipant, parseParticipantDoc, participantToDocPatch, withFirstEntryBracelet, type ParticipantDoc } from './participant-doc';

export function CloudSync() {
  const { participants, cloudId, setCloud, setCloudStatus, upsertParticipant, removeParticipant, setHistory, setRecorder } = useFacePass();
  const lastDoc = useRef<ParticipantDoc | null>(null);
  const uidRef = useRef<string | null>(null);

  // 1. Auth state → ensure the participant document exists → live snapshots (profile + history) into the store.
  useEffect(() => {
    const auth = getFirebaseAuth();
    const db = getFirebaseDb();
    if (!auth || !db) return;
    setCloudStatus({ state: 'signed-out' });
    const onError = (err: unknown) => setCloudStatus({ state: 'error', message: firestoreErrorText(err) });

    // New entries/exits of the signed-in participant are written as soon as they happen.
    // (Payments and top-ups are written by wallet-service together with the balance change.)
    setRecorder(event => {
      const uid = uidRef.current;
      if (!uid || event.kind !== 'entry' || event.item.participantId !== uid) return;
      recordEntry(db, uid, event.item).catch(onError);
    });

    let unsubscribers: (() => void)[] = [];
    const stopListening = () => { unsubscribers.forEach(u => u()); unsubscribers = []; };

    const unsubscribeAuth = onAuthStateChanged(auth, async user => {
      stopListening();
      if (!user) {
        if (uidRef.current) removeParticipant(uidRef.current);
        uidRef.current = null;
        lastDoc.current = null;
        setCloud(null, { state: 'signed-out' });
        return;
      }
      setCloudStatus({ state: 'connecting' });
      try {
        await ensureParticipantDoc(db, user);
        uidRef.current = user.uid;
        unsubscribers.push(onSnapshot(
          participantRef(db, user.uid),
          snap => {
            const parsed = parseParticipantDoc(snap.data({ serverTimestamps: 'estimate' }));
            if (!parsed) return;
            lastDoc.current = parsed;
            upsertParticipant(docToParticipant(user.uid, parsed));
            setCloud(user.uid, { state: 'ready', email: user.email ?? parsed.email });
          },
          onError,
        ));
        unsubscribers.push(subscribeHistory(
          db,
          user.uid,
          list => setHistory(user.uid, { transactions: list }),
          list => setHistory(user.uid, { entries: list }),
          onError,
        ));
      } catch (err) {
        onError(err);
      }
    });

    return () => {
      unsubscribeAuth();
      stopListening();
      setRecorder(null);
    };
    // Store setters are stable (functional updates / refs); subscribe once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Local changes (payment, entry, top-up, consent, bracelet block) → Firestore.
  const me = cloudId ? participants.find(p => p.id === cloudId) : undefined;
  useEffect(() => {
    const db = getFirebaseDb();
    const prev = lastDoc.current;
    if (!db || !me || !prev || !cloudId) return;
    const patch = withFirstEntryBracelet(prev, participantToDocPatch(me, prev));
    if (Object.keys(patch).length === 0) return;
    lastDoc.current = applyPatch(prev, patch); // optimistic: avoids writing the same change twice
    writeParticipantPatch(db, cloudId, patch).catch(err => setCloudStatus({ state: 'error', message: firestoreErrorText(err) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, cloudId]);

  return null;
}
