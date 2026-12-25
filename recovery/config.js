// Включить только после проверки доставки служебной почты и точного Redirect URL.
export const recoveryEnabled = true;
export const callback = globalThis.location?.origin === 'https://gym.mattgrabar.online'
  ? 'https://gym.mattgrabar.online/recovery/'
  : 'https://mattgrabar.github.io/3D_gym_example/recovery/';
