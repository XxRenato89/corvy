import { createApp } from 'vue';
import './styles/theme.css';
import App from './App.vue';

// Dentro de la app Android la barra de estado ya tiene su espacio: el panel no suma otro arriba.
if (window.ReactNativeWebView) document.documentElement.classList.add('in-app');

createApp(App).mount('#app');
