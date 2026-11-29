import {optimizeAlloy} from './optimizer.mjs';

self.onmessage = ({data}) => {
  try {
    self.postMessage({result: optimizeAlloy(data.recipe, data.equipment, data.request)});
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
