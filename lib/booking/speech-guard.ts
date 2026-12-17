const WEEKDAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

/** Removes a made-up "it's Friday at 2:10" from a greeting. Visit times stay. */
export function stripInventedNow(text: string): string {
  const stripped = text
    .replace(new RegExp(`\\b(?:it'?s|it is)\\s+(?:${WEEKDAY})(?:\\s+at\\s+\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?)?\\b\\s*[.,—–-]*\\s*`, "gi"), "")
    .replace(/\b(?:it'?s|it is)\s+\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)?\b\s*[.,—–-]*\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return stripped || "How can I help you today?";
}

export function givesMedicalAdvice(text: string): boolean {
  return /\b(symptoms?|diagnos\w*|treatments?|medications?|medicines?|prescri\w*)\b/i.test(text);
}

/** Desk instructions that must never be shown or spoken to a patient. */
/**
 * The writer must not say a name was saved when the desk has none.
 * "I've put down the name as sick" while the visit has no name is a false confirmation.
 */
export function claimsMissingName(spoken: string, patientName: string | null | undefined): boolean {
  if (patientName) return false;
  return /\b(?:name as|down as|under the name|put (?:you|it|that|this) (?:down )?(?:as|under)|got you down as|booked under)\b/i.test(spoken);
}

/** When the desk is still asking for a name, the reply has to ask for it. */
export function dropsNameQuestion(facts: string, spoken: string): boolean {
  return /name is still needed/i.test(facts) && !/\?/.test(spoken);
}

export function readsLikeScript(text: string): boolean {
  return /\b(?:you are mira|do not guess|no visit is in progress|answer only from|clinic notes|they greeted you|they asked|they said (?:goodbye|thank you)|do not invent|do not mention the current|do not read the labels|you are not a doctor)\b/i.test(
    text
  );
}

const CHAT = new Set([
  "the", "and", "for", "you", "your", "are", "our", "can", "how", "what", "when", "where",
  "who", "does", "do", "did", "not", "but", "yes", "yeah", "sure", "okay", "hey", "let",
  "that", "this", "have", "has", "with", "about", "from", "just", "like", "want", "need",
  "help", "know", "tell", "ask", "get", "make", "right", "now", "today", "here", "there",
  "something", "anything", "else", "please", "sorry", "thanks", "thank", "welcome", "still",
  "into", "over", "out", "all", "any", "some", "them", "their", "was", "were", "been",
  "being", "would", "could", "should", "will", "its", "it's", "im", "i'm", "don't", "dont",
  "can't", "cannot", "able", "really", "very", "also", "too", "one", "though", "down",
  "written", "file", "mean", "means", "unclear", "looking", "book", "booking", "visit",
  "question", "clinic", "front", "desk", "call", "phone", "happy", "hello", "through",
  "hours", "price", "prices", "cost", "open", "closed", "insurance", "address", "parking",
]);

/** Words that are a clinic fact. Fine only when that word is already in the allowed reply. */
const POLICY = new Set([
  "referral", "referrals", "kaiser", "medicaid", "medicare", "copay", "deductible",
  "prescription", "vaccine", "covid", "portal", "suite", "specialist", "specialists",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "doctor", "physician", "brain", "surgery",
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

/**
 * True when a rewrite answers an unknown question or adds a price, time, phone,
 * or policy that was not in the allowed reply.
 */
export function rejectedRewrite(allowed: string, spoken: string, userMessage: string): boolean {
  if (readsLikeScript(spoken)) return true;
  if (/don'?t have|do not have/i.test(allowed) && !/don'?t have|do not have|not written down/i.test(spoken)) return true;
  if (/\$\d/.test(spoken) && !/\$\d/.test(allowed)) return true;
  if (/\b\d{1,2}:\d{2}\b/.test(spoken) && !/\b\d{1,2}:\d{2}\b/.test(allowed)) return true;
  const allowedPhones = new Set(allowed.match(/\(\d{3}\)\s*\d{3}-\d{4}/g) ?? []);
  for (const phone of spoken.match(/\(\d{3}\)\s*\d{3}-\d{4}/g) ?? []) {
    if (!allowedPhones.has(phone)) return true;
  }

  const allowedWords = new Set(words(allowed));
  const topic = new Set(words(userMessage).filter((word) => word.length > 3 && !allowedWords.has(word) && !CHAT.has(word)));
  for (const word of words(spoken)) {
    if (topic.has(word)) return true;
    if (POLICY.has(word) && !allowedWords.has(word)) return true;
  }
  return false;
}
