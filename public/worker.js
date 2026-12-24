import {generate} from './cut.mjs';
self.onmessage = async event => {
  try {
    const result = await generate(event.data);
    self.postMessage(result,[result.zip.buffer]);
  } catch (error) {
    self.postMessage({error:error.message || 'Check that the mesh is closed with outward normals.'});
  }
};
