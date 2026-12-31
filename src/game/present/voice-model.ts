/**
 * The model that speaks for the pirate radio's hosts, its three files and its voices in a folder of their own beside the songs (docs/DEPLOY.md).
 * Phonon 13M may only be used free of charge. The one to put here instead for a game that earns money: Phonon 31M, folder `phonon-31m/`, 67 MB, Apache License 2.0.
 */
export const VOICE_MODEL = {
  name: "Phonon 13M",
  author: "Gradium",
  folder: "phonon-13m/",
  /** What the first use downloads: the model, one voice and the program that runs it. */
  megabytes: 24,
  url: "https://huggingface.co/gradium/phonon-13.3m-en",
  license: "CC BY-NC 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/",
} as const;

/** The voices and the program, for the credits. */
export const VOICE_CREDITS = {
  voicesUrl: "https://huggingface.co/gradium/phonon-voices",
  voicesLicense: "Apache License 2.0",
  runtimeUrl: "https://www.npmjs.com/package/phonon-tts",
  runtimeLicense: "MIT or Apache License 2.0",
} as const;

/** Who speaks: the voices' own names, each a file of the catalog by its number. */
const VOICES = {
  freya: "GgfEkEJtxZR7gnpy",
  delia: "nGzMHMPAWGaJFHOo",
  bryony: "gfP44RlHwr2kEwk7",
  sterling: "6MFfc37kq0sBjBjy",
} as const;

export type VoiceName = keyof typeof VOICES;

/** The voice of Dee, who started the show. */
export const DEE_VOICE: VoiceName = "freya";

/** Where the model and the voices are served from. */
export function voiceUrls(base: string): { model: string; tokenizer: string; config: string; voices: Record<VoiceName, string> } {
  const folder = `${base}voices/${VOICE_MODEL.folder}`;
  const voiceUrl = (id: string): string => `${base}voices/${id}.safetensors`;
  return {
    model: `${folder}model.q8.gguf`,
    tokenizer: `${folder}tokenizer.json`,
    config: `${folder}config.json`,
    voices: { freya: voiceUrl(VOICES.freya), delia: voiceUrl(VOICES.delia), bryony: voiceUrl(VOICES.bryony), sterling: voiceUrl(VOICES.sterling) },
  };
}
