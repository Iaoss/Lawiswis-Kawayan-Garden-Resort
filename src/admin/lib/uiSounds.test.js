let originalAudioContext;
let originalWebkitAudioContext;

beforeEach(() => {
  jest.resetModules();
  originalAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
  originalWebkitAudioContext = Object.getOwnPropertyDescriptor(window, 'webkitAudioContext');
});

afterEach(() => {
  if (originalAudioContext) Object.defineProperty(window, 'AudioContext', originalAudioContext);
  else delete window.AudioContext;
  if (originalWebkitAudioContext) Object.defineProperty(window, 'webkitAudioContext', originalWebkitAudioContext);
  else delete window.webkitAudioContext;
});

test('waits for a suspended mobile audio context to resume before playing the chime', async () => {
  let resumeAudio;
  const context = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    resume: jest.fn(() => new Promise(resolve => {
      resumeAudio = () => {
        context.state = 'running';
        resolve();
      };
    })),
    createOscillator: jest.fn(() => ({
      type: '',
      frequency: { setValueAtTime: jest.fn() },
      connect: jest.fn(),
      start: jest.fn(),
      stop: jest.fn(),
    })),
    createGain: jest.fn(() => ({
      gain: {
        setValueAtTime: jest.fn(),
        exponentialRampToValueAtTime: jest.fn(),
      },
      connect: jest.fn(),
    })),
  };
  window.AudioContext = jest.fn(() => context);
  const { playNotificationSound } = require('./uiSounds');

  playNotificationSound();

  expect(context.resume).toHaveBeenCalledTimes(1);
  expect(context.createOscillator).not.toHaveBeenCalled();

  resumeAudio();
  await Promise.resolve();

  expect(context.createOscillator).toHaveBeenCalledTimes(3);
});
