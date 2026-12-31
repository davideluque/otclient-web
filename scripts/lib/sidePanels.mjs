/* global localStorage */
/** Settings > Display > Side panels: Never. The windows float over the world in a wide window too, as they do in every other one. */
export const noPanels = {'otclient.settings.device.sidePanels':'false'};
export const withoutPanels = page => page.addInitScript(values => {
  for (const key of Object.keys(values)) localStorage.setItem(key,values[key]);
}, noPanels);
