import { createCourseRouter } from '../../server/courses';

let reportAnalysis: () => void = () => {};
const enteredAnalysis = new Promise<void>(resolve => { reportAnalysis = resolve; });
const timedtext = 'https://www.youtube.com/api/timedtext?lang=en';
const app = createCourseRouter({
  directory: process.argv[2],
  allowLocalCaptions: true,
  fetchImpl: async input => String(input) === timedtext
    ? new Response('<text start="0" dur="10">Start the lesson</text>')
    : new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: 'OK' },
      videoDetails: { title: 'Concurrent course', lengthSeconds: '600' },
      captions: { playerCaptionsTracklistRenderer: {
        captionTracks: [{ languageCode: 'en', baseUrl: timedtext }]
      } }
    })};</script>`),
  analyze: async () => {
    reportAnalysis();
    // The parent terminates this process while it has a job in progress.
    return new Promise<string>(() => {});
  }
});
const result = await app.request('/jobs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=AbCdEf12345' })
});
if (result.status !== 202) throw new Error(await result.text());
const { id } = await result.json();
await enteredAnalysis;
process.send?.({ id });
