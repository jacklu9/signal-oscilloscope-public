/* NUCLEO-F446RE / STM32CubeF4 HAL. See docs/hardware.md for CubeMX setup. */
#include "main.h"
#include "sensor_stream.h"
#include "sensor_sender.h"
#include <string.h>

extern ADC_HandleTypeDef hadc1;
extern UART_HandleTypeDef huart2;
extern TIM_HandleTypeDef htim2;

static SensorSender sender;
/* The HAL interrupt transfer owns this memory until it returns to READY. */
static uint8_t uart_tx[sizeof(sender.line)];

static bool read_channel(uint32_t channel, uint16_t *out) {
    ADC_ChannelConfTypeDef conf = {0};
    conf.Channel = channel;
    conf.Rank = 1;
    conf.SamplingTime = ADC_SAMPLETIME_84CYCLES;
    if (HAL_ADC_ConfigChannel(&hadc1, &conf) != HAL_OK) return false;
    if (HAL_ADC_Start(&hadc1) != HAL_OK) return false;
    HAL_StatusTypeDef result = HAL_ADC_PollForConversion(&hadc1, 1u);
    if (result == HAL_OK) *out = (uint16_t)HAL_ADC_GetValue(&hadc1);
    HAL_StatusTypeDef stopped = HAL_ADC_Stop(&hadc1);
    return result == HAL_OK && stopped == HAL_OK;
}

static bool read_pair(uint16_t *a, uint16_t *b) {
    return read_channel(ADC_CHANNEL_0, a) && read_channel(ADC_CHANNEL_1, b);
}

static size_t write_some(const char *data, size_t length) {
    if (length > sizeof(uart_tx) || HAL_UART_GetState(&huart2) != HAL_UART_STATE_READY) return 0;
    memcpy(uart_tx, data, length);
    return HAL_UART_Transmit_IT(&huart2, uart_tx, (uint16_t)length) == HAL_OK ? length : 0;
}

void sensor_stream_init(void) {
    sender.id = "f446-adc";
    sender.channel_a = "PA0";
    sender.channel_b = "PA1";
    if (HAL_TIM_Base_Start(&htim2) != HAL_OK) Error_Handler();
}

void sensor_stream_poll(void) {
    uint32_t now = __HAL_TIM_GET_COUNTER(&htim2);
    bool held = HAL_GPIO_ReadPin(GPIOB, GPIO_PIN_5) == GPIO_PIN_RESET;
    sensor_poll(&sender, now, held, read_pair, write_some);
}
