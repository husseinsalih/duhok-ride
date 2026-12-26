// All on-screen wording. The Kurdish (Badini) lines are a draft to be checked by a speaker.
export const EN = {
  title: 'Duhok Ride',
  intro: 'Deliver warm bread to 5 neighbours on Nawroz Road before it goes cold. Pull over to their side and stop beside the yellow light.',
  start: 'Start',
  again: 'Ride again',
  won: 'All the bread is delivered!',
  lost: 'The bread went cold.',
  delivered: 'Delivered!',
  crash: 'Crash!',
  keys: '↑ pedal · ↓ brake · ← → steer · R restart · M sound',
  touch: '▲ pedal · ■ brake · ◀ ▶ steer · ↻ restart',
  status: (time, done, total) => `⏱ ${time}s · 🍞 ${done}/${total}`,
  next: (metres, ahead, right) => `Next: ${metres} m ${ahead ? 'ahead' : 'behind, turn back'}, ${right ? 'right' : 'left'} side`,
  result: (done, total, points) => `${done} of ${total} delivered · score ${points}`,
};

export const KU = {
  title: 'نانێ گەرم',        // Warm bread
  start: 'دەستپێبکە',        // Start
  again: 'دیسا',            // Again
  won: 'نان هەمی گەهشت!',    // All the bread arrived
  lost: 'نان سار بوو.',      // The bread went cold
};
