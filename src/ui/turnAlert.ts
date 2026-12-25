interface AlertDocument {
  title: string;
  visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
}

/**
 * Says it is your turn while the tab is hidden. Call the returned function whenever the match
 * state changes, with whether the local player is up; it acts once, as the turn starts.
 */
export function createTurnAlert(doc: AlertDocument, play: () => void): (myTurn: boolean) => void {
  const title = doc.title;
  let wasMine = false;
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') doc.title = title;
  });
  return (myTurn) => {
    if (!myTurn) doc.title = title;
    else if (!wasMine && doc.visibilityState === 'hidden') {
      doc.title = `Your turn! · ${title}`;
      play();
    }
    wasMine = myTurn;
  };
}
