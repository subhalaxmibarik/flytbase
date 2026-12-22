// Prefer Netlify environment variables (GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY): they win over this file and never enter git.
// Pasting a key here works, but a key committed to git stays in its history even after you delete it. One key is enough; Gemini is recommended.
// This file runs on the server only. Visitors to the site never receive it.
// Keep the GitHub repository PRIVATE, or anyone who opens it can read the key.
export const KEYS = {
  gemini: '',      // get one at aistudio.google.com/apikey
  groq: '',        // get one at console.groq.com/keys
  openrouter: '',  // get one at openrouter.ai/keys
};
