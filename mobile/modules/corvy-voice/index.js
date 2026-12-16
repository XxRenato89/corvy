// "Oye Corvy" en segundo plano (Android). Todo el trabajo vive en el servicio nativo: la app puede estar cerrada.
import { requireOptionalNativeModule } from 'expo';

export default requireOptionalNativeModule('CorvyVoice');
