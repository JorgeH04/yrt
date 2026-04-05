// import { createFlow } from '@builderbot/bot';
// import { audioFlow } from './audioFlow.js';
 
// export default createFlow([audioFlow]);


// import { createFlow } from '@builderbot/bot';
// import { welcomeFlow, audioFlow } from './audioFlow.js';

// export default createFlow([welcomeFlow, audioFlow]);


import { createFlow } from '@builderbot/bot';
import { welcomeFlow, audioFlow } from './audioFlow.js';

export default createFlow([welcomeFlow, audioFlow]);