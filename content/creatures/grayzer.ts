import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const GRAYZER_PAINT = [
  region("Ceramic armour",0xe1ded1,0x678281,0x9ea5ae),
  region("Graphite frame",0x555e67,0x52545a,0x3c494c),
  region("Actuators",0xa1aeb5,0x8d938d,0x806443),
  region("Deck panels",0x79858a,0x61554a,0x79726a),
  region("Bearing trim",0xe89848,0xf0c673,0xc27252),
  region("Collector lines",0x37e2fc,0x61ffd0,0x8aa4ff),
];
export const GRAYZER: readonly Def[] = [{
  type:"species",class:"creature",id:"core:grayzer",tag:"grayzer",aliases:["greyzar","grayzor"],
  mesh:"core:grayzer",skeleton:"grayzer",regions:GRAYZER_PAINT,color:GRAYZER_PAINT[0]!.colors[0]![0],
  radius:3.4, height:9.5, eyeHeight:9.3, mass:46000,drag:1750,size:"large",
  footprint:{back:-6.63,front:6.42,radius:3.28,clearance:4.1,
    parts: [-1, 1].flatMap(side => [
      { from: -6.92, to: -6.16, side: side * 2.94, up: 2.1, halfHeight: 2.1, radius: 1.18 },
      { from: 5.8, to: 6.75, side: side * 2.93, up: 2.1, halfHeight: 2.1, radius: 1.15 },
    ]), head:{ahead:13.68,up:15.64,radius:.72}},
  walkSpeed:2.4,sprintMul:1.6666667,swimDepth:5,swimSpeed:2,turn:17,strafe:false,jumpSpeed:4.1,
  camera:{height:12.4,distance:26,forward:3,avoidBody:true},
  seats:[{id:"rider",driver:true,socket:"seat",anchor:[0,10.50,4.26],entry:[4.5,0,.6],
    rider:{hands:["grip_l","grip_r"],feet:["rest_l","rest_r"],knees:["knee_l","knee_r"]}}],
  playable:true,temper:"defends",sight:28,leash:50,slots:300,keeps:4,killXp:170,
  stamina:{sprint:14,regen:11,jump:38},
  fists:75,bite:{reach:8.5,ticks:59,lands:36,stamina:18},
  combat:{primary:{name:"Pile driver",clip:"attack",socket:"stomp",radius:1.53,reach:8.5,damage:75,type:"melee",ticks:59,lands:36,through:40,stamina:18}},
  takes:{bullet:.62},corpse:{health:780,roll:7},drops:[{item:"core:electronics",min:1,max:3},{item:"core:ingot",min:1,max:2}],
  torporDrain:1.7,taming:{a0:3600,a1:120,foodBase:.0025,proneMult:168,k:1.2},
  eats:[{item:"core:berry",food:28,affinity:20}],food:{max:3200,perHour:.29},
  stats:{health:[4600,.16,.042],stamina:[650,.1,.1],oxygen:[150,.1,.1],food:[3200,.1,.1],weight:[4200,.025,.04],
    melee:[1,.05,.017],speed:[1,0,0],torpidity:[2400,.06,0]},
}];
