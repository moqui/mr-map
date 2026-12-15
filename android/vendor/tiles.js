import {PMTiles} from "pmtiles";
import {VectorTile} from "@mapbox/vector-tile";
import Pbf from "pbf";
window.vectorMaps={PMTiles,decode:bytes=>new VectorTile(new Pbf(new Uint8Array(bytes))).layers};
