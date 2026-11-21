import { inputFromCar, type CarLike } from './inputs';
import { analyseHandling, analysePerformance } from './model';
import type { Analysis, VehicleInput } from './types';

export function analyse(input: VehicleInput): Analysis {
  const performance = analysePerformance(input);
  const notes: string[] = [];
  const handling = analyseHandling(input, performance.topSpeed, performance.peakAccelG, performance.peakDecelG);
  if (handling.kLow < 0) notes.push(`Oversteers at low lateral g (critical speed ${((handling.criticalSpeed ?? 0) * 3.6).toFixed(0)} km/h): the yaw gain grows without bound above it.`);
  if (handling.rollGradient > 8) notes.push('Roll gradient above 8 deg/g: the body leans a lot; stiffen the springs or bars.');
  if (handling.ride.front.zetaBump < 0.15 || handling.ride.rear.zetaBump < 0.15) notes.push('Bump damping ratio below 0.15: the body will keep bouncing.');
  if (handling.ride.front.zetaRebound > 1.2 || handling.ride.rear.zetaRebound > 1.2) notes.push('Rebound damping ratio above 1.2: the wheels will pack down over bumps.');
  if (handling.flatRideRatio < 0.9) notes.push('Rear ride frequency is well below the front: the car will pitch.');
  return { input, handling, performance, notes };
}

export const analyseCar = (car: CarLike): Analysis => analyse(inputFromCar(car));
