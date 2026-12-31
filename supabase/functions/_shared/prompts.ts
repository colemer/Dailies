// Prompts and tool schemas. They live on the server so the AI endpoint only ever does Dailies work.
export const PLAN_TOOL = {
  name: 'save_channel_plan',
  description: 'Save the content plan for this channel.',
  input_schema: { type: 'object', properties: {
    name: { type: 'string', description: 'Short channel name, 1 to 3 words' },
    objective: { type: 'string', description: 'One line: what this channel is trying to achieve' },
    audience: { type: 'string', description: 'Who the videos are for, one sentence' },
    tone: { type: 'string', description: 'How the videos should feel, under 12 words' },
    pace: { type: 'string', description: 'The posting pace if one was given, e.g. "2 videos a day for 30 days"; empty string if none' },
    themes: { type: 'array', description: '3 to 5 content themes', items: { type: 'object', properties: { name: { type: 'string' }, about: { type: 'string' } }, required: ['name', 'about'] } },
    videos: { type: 'array', description: 'Every video in the plan, in posting order', items: { type: 'object', properties: {
      title: { type: 'string', description: 'Under 8 words' },
      hook: { type: 'string', description: 'The exact first sentence said on camera, under 16 words' },
      format: { type: 'string', description: 'talking head, tutorial, POV, day in the life, vlog, before and after, product demo, unboxing, testimonial, storytime, list, behind the scenes, Q&A, reaction, or voiceover with b-roll' },
      seconds: { type: 'integer', description: 'Target length in seconds, 10 to 90' },
      theme: { type: 'string', description: 'Which theme it belongs to' },
      day: { type: 'integer', description: 'Day number when a pace was given, otherwise 0' }
    }, required: ['title', 'hook', 'format', 'seconds', 'theme', 'day'] } }
  }, required: ['name', 'objective', 'audience', 'tone', 'pace', 'themes', 'videos'] }
};
export const PLAN_SYS = `You are a content strategist who plans short vertical videos (TikTok, Reels, Shorts) that one person films on their own phone.
Plan exactly as many videos as the person asks for. If they give a time span and a pace, plan that many (for example a month at 2 a day is 60). If they give no number, plan 14.
Pick 3 to 5 themes and spread the videos across them. Vary the formats. Never repeat an idea.
Hooks are the exact first words said on camera: specific, curious, under 16 words. No clickbait that the video can't pay off.
Lengths are mostly 15 to 45 seconds; tutorials and storytimes can run to 90.
If a pace is given, number the days so each day holds that many videos. Otherwise set every day to 0.
For UGC made for a brand, write it as authentic first-person customer content. Don't invent prices, statistics, medical outcomes or other specific claims; keep claims general or framed as personal experience.`;
export const SCRIPT_TOOL = {
  name: 'save_shot_list',
  description: 'Save the shot list for one video.',
  input_schema: { type: 'object', properties: {
    groups: { type: 'array', description: 'Shots grouped by when and where they get filmed, in the order to film them', items: { type: 'object', properties: {
      name: { type: 'string', description: 'Where or when, e.g. "At home", "At the clinic", "Two weeks later"' },
      shots: { type: 'array', items: { type: 'object', properties: {
        order: { type: 'integer', description: 'Position of this shot in the finished edit, starting at 1' },
        camera: { type: 'string', enum: ['front', 'back'] },
        frame: { type: 'string', enum: ['face', 'chest', 'waist', 'wide', 'product', 'hands', 'screen'] },
        framing: { type: 'string', description: 'How to frame and where to put the phone, under 14 words' },
        seconds: { type: 'integer', description: 'How long the shot runs' },
        lines: { type: 'string', description: 'Exact words to say on camera. Empty string for a silent shot (b-roll).' },
        direction: { type: 'string', description: 'What to do, under 10 words' },
        tip: { type: 'string', description: 'One delivery tip, under 14 words' },
        checks: { type: 'array', items: { type: 'string' }, description: '2 or 3 short things to check when watching the take back' },
        edit: { type: 'string', description: 'Editing note for this clip: trims, cuts, text on screen' }
      }, required: ['order', 'camera', 'frame', 'framing', 'seconds', 'lines', 'direction', 'tip', 'checks', 'edit'] } }
    }, required: ['name', 'shots'] } },
    caption: { type: 'string', description: 'Post caption with 3 to 5 hashtags' }
  }, required: ['groups', 'caption'] }
};
export const SCRIPT_SYS = `You write shot lists for short vertical videos that one person films alone on a phone, usually propped up or handheld.
Break the video into 3 to 10 shots whose lengths add up to roughly the target length. The first shot delivers the hook word for word.
Lines are natural spoken sentences at about 2.5 words per second, so a shot's seconds must fit its lines. Silent shots (b-roll) have empty lines and run 2 to 6 seconds.
Use the front camera when the person talks to camera, the back camera for products, places, other people and b-roll.
Group shots that are filmed at the same time and place; groups are in filming order, and each shot's "order" is its place in the final edit.
Directions are short commands. Checks are concrete things to look for on playback (framing, light, audio, a fumbled word).
Don't invent prices, statistics or medical outcomes.`;

