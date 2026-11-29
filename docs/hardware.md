# USB sensor boards

The Arduino Uno and STM32 examples sample two analog inputs at 100 Hz per input and send ADC counts at 115200 baud, 8N1. A board is one source with two physical inputs. Select the raw trace you want to observe within its instrument slot. To combine two boards, use separate USB ports, bridges and slots.

## Start acquisition

1. Leave the board's acquisition switch open. Connect a USB data cable. Identify the port with `python3 tools/serial_input.py --list` and close any serial monitor.
2. Run the bridge at the project root, substituting the actual device path.

   ```sh
   python3 tools/bridge.py --command python3 tools/serial_input.py --port /dev/cu.usbmodemXXXX --baud 115200
   ```

3. In the intended instrument slot, open **Live input** and connect to `http://127.0.0.1:8765/stream`. When the connection is ready and board startup has finished, close the acquisition switch. For a second board, start its bridge with `--port 8766` before `--command`.
4. Turn the potentiometer or vary the sensor. Open the switch to send the final partial packet and end frame. For the next session, restart the bridge, reconnect the slot and close the switch.

The receiver needs the initial handshake. If the board started first, open its switch and restart the session. [Mac inputs](inputs.md) · [Wire protocol](protocol.md)

## Arduino Uno R3

Keep the [sketch](../examples/arduino/sensor_stream/sensor_stream.ino) beside its [sender header](../examples/arduino/sensor_stream/sensor_sender.h). In Arduino IDE select **Arduino Uno** and the board's port, then upload. For the CLI, install the AVR board core and compile with the following command.

```sh
arduino-cli compile --fqbn arduino:avr:uno examples/arduino/sensor_stream
```

- For a bench test, connect each potentiometer across 5 V and GND, with wipers at A0 and A1. The Uno's 10-bit ADC returns 0–1023. Check the input range of any alternative sensor.
- Place a latching switch or removable jumper between D2 and GND. The sketch enables the pull-up and debounces the switch for 25 ms. USB carries both power and serial data.
- The main loop schedules sequential ADC reads using `micros()` and transmits when serial buffer space is available. [Arduino Uno R3](https://docs.arduino.cc/hardware/uno-rev3/) · [Analog inputs](https://docs.arduino.cc/learn/microcontrollers/analog-input/) · [micros](https://docs.arduino.cc/language-reference/en/functions/time/micros/)

## STM32 NUCLEO-F446RE

Create an STM32CubeF4 HAL project for the NUCLEO-F446RE. Target-specific clocks, pins and HAL structures may differ on other STM32 families. [NUCLEO-F446RE](https://www.st.com/en/evaluation-tools/nucleo-f446re.html) · [NUCLEO-64 board manual](https://www.st.com/resource/en/user_manual/dm00105823-stm32-nucleo64-boards-mb1136-stmicroelectronics.pdf) · [STM32F4 HAL](https://github.com/STMicroelectronics/stm32f4xx-hal-driver)

| Peripheral | Configuration |
|---|---|
| ADC1 | PA0/IN0 and PA1/IN1 as analog inputs. Use 12-bit right-aligned software-triggered single conversions with scan, continuous conversion and DMA disabled. The example switches rank 1 before each read. Observe the chip's ADC clock limits. |
| TIM2 | Configure a 32-bit up-counter with period `0xFFFFFFFF`. Set the prescaler to the APB1 **timer input clock** divided by 1 MHz, minus one. For 84 MHz the prescaler is 83. |
| USART2 | 115200, 8N1, asynchronous, no flow control. PA2 TX, PA3 RX. Enable the USART2 NVIC interrupt and let the generated handler call `HAL_UART_IRQHandler(&huart2)`. |
| GPIO | Configure PB5 as an input with pull-up. Connect the acquisition switch from PB5 to GND. |

Add [sensor_stream.c](../examples/stm32/sensor_stream.c) to `Core/Src` and [sensor_stream.h](../examples/stm32/sensor_stream.h) plus the [shared sender header](../examples/arduino/sensor_stream/sensor_sender.h) to `Core/Inc`. Include `sensor_stream.h` in `main.c`. After GPIO, ADC1, TIM2 and USART2 initialization, call `sensor_stream_init()`. Call `sensor_stream_poll()` repeatedly in the main loop. Supply the generated `hadc1`, `htim2`, `huart2` and interrupt handlers.

Wire the potentiometers across **3.3 V** and GND, with wipers at PA0 and PA1. Plug USB into the ST-LINK connector for its virtual serial port. When using a separate 3.3 V TTL serial adapter, wire TX to RX and share ground. Check solder bridges and the board revision for the actual pin routing. Build and flash the complete Cube project. The 12-bit readings span 0–4095.

## Units and timing

Both firmwares send five samples per packet, nominally every 50 ms. They flush a partial packet on switch release. A full transmit queue or a missed sampling interval ends the session after the samples already collected. ADC counts depend on reference voltage, gain and offset. For body electrodes use an appropriately isolated biopotential acquisition front end. Declare µV only after calibrating the complete measurement chain.

The Uno sketch was cross-compiled with Arduino CLI 1.6.0 and AVR Boards 1.8.8, using 4,988 bytes of flash and 751 bytes of static RAM. Host mocks exercised timer wraparound, partial writes, the final partial packet, backpressure and missed samples. The STM32 adapter ran against a mock HAL. Physical wiring, clocks and interrupt operation still need verification on the chosen board.

```sh
python3 -m unittest discover -s tests -p 'test_firmware.py'
```
