import googleTTS from "google-tts-api";
import fs from "fs";
import fetch from "node-fetch";
import ffmpeg from "fluent-ffmpeg";

/*
  🔥 Detect language automatically
*/
function detectLanguage(text) {
  const hindiRegex = /[\u0900-\u097F]/; // Hindi Unicode range
  return hindiRegex.test(text) ? "hi" : "en";
}

/*
  🔥 Get audio buffer from Google TTS
*/
async function getAudioBuffer(text, lang) {
  const url = googleTTS.getAudioUrl(text, {
    lang: lang,
    slow: false,
    host: "https://translate.google.com",
  });

  const response = await fetch(url);
  const buffer = await response.arrayBuffer();
  return Buffer.from(buffer);
}

/*
  🔥 Main Function
*/
export async function generateVoice(text, voiceName, outputPath) {
  try {
    const lang = detectLanguage(text);

    // 🔥 Split text into 180 character chunks
    const chunks = text.match(/.{1,180}(\s|$)/g);

    const tempFiles = [];

    for (let i = 0; i < chunks.length; i++) {
      const buffer = await getAudioBuffer(chunks[i], lang);

      const tempFile = outputPath.replace(".wav", `_part${i}.mp3`);
      fs.writeFileSync(tempFile, buffer);
      tempFiles.push(tempFile);
    }

    // 🔥 Create concat file
    const concatFile = outputPath.replace(".wav", "_concat.txt");
    fs.writeFileSync(
      concatFile,
      tempFiles.map(file => `file '${file}'`).join("\n")
    );

    // 🔥 Merge all parts
    await new Promise((resolve, reject) => {
  ffmpeg()
    .input(concatFile)
    .inputOptions(["-f", "concat", "-safe", "0"])
    .outputOptions([
      "-filter:a", "atempo=1.25"
    ])
    .output(outputPath)
    .on("end", resolve)
    .on("error", reject)
    .run();
});

    // 🔥 Cleanup temp files
    tempFiles.forEach(file => fs.unlinkSync(file));
    fs.unlinkSync(concatFile);

    console.log(`✅ Voice generated (${lang})`);
  } catch (err) {
    console.error("🔥 TTS Error:", err);
    throw err;
  }
}