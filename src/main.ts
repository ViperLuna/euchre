import './styles.css';
import { App } from './app';
import { unlockAudio } from './sounds';

const app = new App();
(window as unknown as { euchre: App }).euchre = app;

const splash = document.getElementById('splash')!;
const skip = navigator.webdriver || new URLSearchParams(location.search).has('nosplash');
const go = () => { unlockAudio(); splash.classList.add('hide'); app.boot(); };
if (skip) go();
else document.getElementById('splash-go')!.addEventListener('click', go);
